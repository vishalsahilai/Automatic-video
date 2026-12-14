"""Durable JSON checkpoints with Windows sharing and bounded writer serialization."""
from __future__ import annotations
import contextlib
import ctypes
import errno
import json
import os
from pathlib import Path
import threading
import time
import uuid
import weakref

RETRY_TIMEOUT=3.0
MAX_ATTEMPTS=16
_registry=weakref.WeakValueDictionary()
_registry_guard=threading.Lock()


def _transient(exc):
    # ReplaceFileW's ERROR_UNABLE_TO_REMOVE_REPLACED retains BOTH original names.
    # Readers/AV can cause this sharing failure after its initial open succeeds.
    # 1176/1177 have different, potentially partial outcomes and must NOT retry.
    return getattr(exc,'winerror',None) in {5,32,33,1175} or exc.errno in {errno.EACCES,errno.EAGAIN,errno.EDEADLK,errno.EBUSY}


def _retry(operation,deadline,retry_missing=False):
    for attempt in range(MAX_ATTEMPTS):
        try:return operation()
        except OSError as exc:
            remaining=deadline-time.monotonic()
            if not (_transient(exc) or (retry_missing and exc.errno==errno.ENOENT)) or attempt==MAX_ATTEMPTS-1 or remaining<=0:
                if hasattr(exc,'add_note'):exc.add_note('Checkpoint operation stopped after bounded retries. Existing data was retained; check Windows file locks or permissions. No permissions were changed.')
                raise
            time.sleep(min(.01*(2**min(attempt,5)),.25,remaining))


def _thread_lock(path):
    key=os.path.normcase(str(path.resolve()))
    with _registry_guard:
        lock=_registry.get(key)
        if lock is None:lock=threading.Lock();_registry[key]=lock
        return lock


@contextlib.contextmanager
def writer_lock(path):
    """Short per-target lock; persistent sidecar is never deleted, including on crash."""
    deadline=time.monotonic()+RETRY_TIMEOUT
    lock=_thread_lock(path)
    if not lock.acquire(timeout=RETRY_TIMEOUT):raise TimeoutError(f'Checkpoint writer is busy: {path.name}')
    handle=None;locked=False
    try:
        handle=_retry(lambda:path.with_name('.'+path.name+'.write.lock').open('a+b'),deadline)
        handle.seek(0,2)
        if handle.tell()==0:handle.write(b'0');handle.flush()
        handle.seek(0)
        if os.name=='nt':
            import msvcrt
            _retry(lambda:msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1),deadline)
        else:
            import fcntl
            _retry(lambda:fcntl.flock(handle,fcntl.LOCK_EX|fcntl.LOCK_NB),deadline)
        locked=True
        yield deadline
    finally:
        try:
            if handle is not None:
                try:
                    if locked:
                        if os.name=='nt':handle.seek(0);msvcrt.locking(handle.fileno(),msvcrt.LK_UNLCK,1)
                        else:fcntl.flock(handle,fcntl.LOCK_UN)
                finally:handle.close()
        finally:lock.release()


def _read_text(path):
    if os.name!='nt':return path.read_text(encoding='utf-8-sig')
    # Python's normal file open can deny FILE_SHARE_DELETE and obstruct os.replace.
    import msvcrt
    from ctypes import wintypes
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    kernel.CreateFileW.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,ctypes.c_void_p,wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE]
    kernel.CreateFileW.restype=wintypes.HANDLE
    kernel.CloseHandle.argtypes=[wintypes.HANDLE];kernel.CloseHandle.restype=wintypes.BOOL
    handle=kernel.CreateFileW(str(path.resolve()),0x80000000,7,None,3,128,None)
    if handle==ctypes.c_void_p(-1).value:raise ctypes.WinError(ctypes.get_last_error())
    try:fd=msvcrt.open_osfhandle(handle,os.O_RDONLY|os.O_BINARY)
    except Exception:kernel.CloseHandle(handle);raise
    with os.fdopen(fd,'r',encoding='utf-8-sig') as stream:return stream.read()


def read(path,default=None):
    path=Path(path)
    # ReplaceFileW can briefly hide the name while existing handles retain old data.
    # A persistent writer sidecar distinguishes this from a never-created cache.
    retry_missing=path.with_name('.'+path.name+'.write.lock').exists()
    try:return json.loads(_retry(lambda:_read_text(path),time.monotonic()+RETRY_TIMEOUT,retry_missing=retry_missing))
    except FileNotFoundError:return default


def _replace(temp,path):
    if os.name!='nt':return os.replace(temp,path)
    from ctypes import wintypes
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    kernel.ReplaceFileW.argtypes=[wintypes.LPCWSTR,wintypes.LPCWSTR,wintypes.LPCWSTR,wintypes.DWORD,ctypes.c_void_p,ctypes.c_void_p]
    kernel.ReplaceFileW.restype=wintypes.BOOL
    # MoveFileExW (Python os.replace) can reject even a share-delete reader.
    # ReplaceFileW supports these readers and preserves the destination ACL.
    if kernel.ReplaceFileW(str(path.resolve()),str(temp.resolve()),None,0,None,None):return
    error=ctypes.get_last_error()
    if error in {2,3} and not path.exists():return os.replace(temp,path)  # first creation
    raise ctypes.WinError(error)


def atomic(path,data):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    with writer_lock(path) as deadline:
        temp=path.with_name(path.name+'.'+uuid.uuid4().hex+'.pending')
        durable=False
        try:
            with temp.open('x',encoding='utf8') as stream:
                json.dump(data,stream,indent=2,ensure_ascii=True);stream.flush();os.fsync(stream.fileno())
            durable=True
            _retry(lambda:_replace(temp,path),deadline)
        finally:
            # A fully written receipt must survive prolonged locks for safe recovery.
            # Never delete/rename the existing destination as a fallback.
            if not durable:
                with contextlib.suppress(OSError):temp.unlink(missing_ok=True)
