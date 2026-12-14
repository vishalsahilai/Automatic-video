"""Offline Windows locking/concurrency/crash regression tests; no provider network."""
import concurrent.futures
import ctypes
import hashlib
import json
import multiprocessing
import os
from pathlib import Path
import threading
import time
from ctypes import wintypes
import pytest
from money_atlas import checkpoints as cp
from money_atlas.api_usage import UsageLedger
from money_atlas.planning import PlannerAPI
from money_atlas.flow.batch import exclusive
from tests.integration.test_automation import preferences


def _writer(file,writer,count):
    from money_atlas.checkpoints import atomic
    for index in range(count):atomic(Path(file),{'writer':writer,'index':index,'payload':str(writer)*4096})


def _crash_during_replace(file,ready):
    from money_atlas import checkpoints
    original=checkpoints._replace
    def wait(src,dst):
        if Path(dst)==Path(file):ready.send('durable');time.sleep(60)
        return original(src,dst)
    checkpoints._replace=wait
    checkpoints.atomic(Path(file),{'new':'not published yet'})


def _api_crash(folder,mode,ready):
    from money_atlas import checkpoints
    from money_atlas.planning import PlannerAPI
    from money_atlas.api_usage import UsageLedger
    settings=dict(preferences(),character_reference='')
    api=PlannerAPI(settings)
    api.ledger=UsageLedger(Path(folder),settings)
    original=checkpoints._replace
    def blocked(src,dst):
        if mode=='receipt' and Path(dst).parent.name=='responses':ready.send('receipt staged');time.sleep(60)
        return original(src,dst)
    checkpoints._replace=blocked
    def transport(*_):
        (Path(folder)/'submitted.txt').write_text('one offline simulated request')
        if mode=='unknown':ready.send('sent');time.sleep(60)
        return {'choices':[{'message':{'content':'{"end_units":[1]}'}}],'usage':{'prompt_tokens':11,'completion_tokens':4}}
    api.transport=transport;api.json('Group original units',{'units':[]})


def _deny_delete(path):
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    kernel.CreateFileW.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,ctypes.c_void_p,wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE]
    kernel.CreateFileW.restype=wintypes.HANDLE
    kernel.CloseHandle.argtypes=[wintypes.HANDLE];kernel.CloseHandle.restype=wintypes.BOOL
    handle=kernel.CreateFileW(str(path),0x80000000,3,None,3,128,None)
    assert handle!=ctypes.c_void_p(-1).value
    return kernel,handle


def test_thread_writers_and_live_readers_never_observe_partial_json(tmp_path):
    file=tmp_path/'job.json';cp.atomic(file,{'writer':0,'index':0,'payload':'0'*4096});stop=threading.Event();errors=[];reads=[]
    def reader():
        while not stop.is_set():
            try:
                row=cp.read(file);assert row['payload']==str(row['writer'])*4096;reads.append(1)
            except Exception as error:errors.append(str(error));stop.set()
    readers=[threading.Thread(target=reader) for _ in range(3)]
    for thread in readers:thread.start()
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            futures=[pool.submit(_writer,str(file),writer,20) for writer in range(1,7)]
            for future in futures:future.result()
    finally:
        stop.set()
        for thread in readers:thread.join()
    assert not errors and reads and not list(tmp_path.glob('*.pending'))


def test_process_writers_serialize_without_corruption(tmp_path):
    file=tmp_path/'job.json';cp.atomic(file,{'writer':0,'index':0,'payload':'0'*4096})
    ctx=multiprocessing.get_context('spawn');processes=[ctx.Process(target=_writer,args=(str(file),i,12)) for i in range(1,5)]
    for process in processes:process.start()
    while any(process.is_alive() for process in processes):
        row=cp.read(file);assert row['payload']==str(row['writer'])*4096;time.sleep(.003)
    for process in processes:process.join(10);assert process.exitcode==0
    assert not list(tmp_path.glob('*.pending'))


@pytest.mark.skipif(os.name!='nt',reason='actual Windows sharing handle')
def test_temporary_external_windows_file_lock_is_retried(tmp_path):
    file=tmp_path/'job.json';cp.atomic(file,{'version':1});kernel,handle=_deny_delete(file)
    timer=threading.Timer(.2,lambda:kernel.CloseHandle(handle));timer.start();start=time.monotonic()
    try:cp.atomic(file,{'version':2})
    finally:timer.join()
    assert time.monotonic()-start>=.15 and cp.read(file)=={'version':2}


@pytest.mark.skipif(os.name!='nt',reason='actual Windows sharing handle')
def test_persistent_lock_is_bounded_and_preserves_old_and_staged_data(tmp_path,monkeypatch):
    file=tmp_path/'job.json';cp.atomic(file,{'old':'keep'});before=file.read_bytes();kernel,handle=_deny_delete(file)
    monkeypatch.setattr(cp,'RETRY_TIMEOUT',.12);start=time.monotonic()
    try:
        with pytest.raises(PermissionError):cp.atomic(file,{'completed_response':'retain staged bytes'})
    finally:kernel.CloseHandle(handle)
    assert time.monotonic()-start<1 and file.read_bytes()==before
    staged=list(tmp_path.glob('job.json.*.pending'));assert len(staged)==1 and cp.read(staged[0])=={'completed_response':'retain staged bytes'}


@pytest.mark.skipif(os.name!='nt',reason='Windows FILE_SHARE_DELETE')
def test_reader_can_remain_open_during_replace(tmp_path,monkeypatch):
    file=tmp_path/'job.json';cp.atomic(file,{'old':True});entered=threading.Event();release=threading.Event();original=cp.os.fdopen;values=[]
    class Hold:
        def __init__(self,stream):self.stream=stream
        def __enter__(self):entered.set();assert release.wait(5);return self.stream
        def __exit__(self,*args):self.stream.close()
    monkeypatch.setattr(cp.os,'fdopen',lambda *a,**kw:Hold(original(*a,**kw)))
    thread=threading.Thread(target=lambda:values.append(cp.read(file)));thread.start();assert entered.wait(5)
    try:cp.atomic(file,{'new':True})
    finally:release.set();thread.join()
    assert values==[{'old':True}] and json.loads(file.read_text())=={'new':True}


def test_killed_writer_releases_process_lock_and_old_checkpoint_survives(tmp_path):
    file=tmp_path/'job.json';cp.atomic(file,{'stable':True});ctx=multiprocessing.get_context('spawn');parent,child=ctx.Pipe();process=ctx.Process(target=_crash_during_replace,args=(str(file),child));process.start()
    try:assert parent.poll(15) and parent.recv()=='durable'
    finally:process.terminate();process.join(10)
    assert cp.read(file)=={'stable':True} and list(tmp_path.glob('job.json.*.pending'))
    cp.atomic(file,{'recovered':True});assert cp.read(file)=={'recovered':True}


@pytest.mark.parametrize('mode',['receipt','unknown'])
def test_interrupted_api_request_does_not_resubmit(tmp_path,mode):
    script=tmp_path/'script.txt';script.write_bytes(b'Exact original script.\r\n')
    reference=tmp_path/'reference.png';reference.write_bytes(b'unchanged fixture reference')
    hashes=[hashlib.sha256(file.read_bytes()).hexdigest() for file in [script,reference]]
    folder=tmp_path/'planning';ctx=multiprocessing.get_context('spawn');parent,child=ctx.Pipe();process=ctx.Process(target=_api_crash,args=(str(folder),mode,child));process.start()
    try:assert parent.poll(15);parent.recv()
    finally:process.terminate();process.join(10)
    assert (folder/'submitted.txt').read_text()=='one offline simulated request'
    settings=dict(preferences(),character_reference='');api=PlannerAPI(settings,transport=lambda *_:pytest.fail('Recovery must not submit another request'));api.ledger=UsageLedger(folder,settings)
    if mode=='receipt':
        assert api.json('Group original units',{'units':[]})=={'end_units':[1]}
        assert api.ledger.totals()['input_tokens']==11 and api.ledger.totals()['unknown_outcomes']==0
    else:
        with pytest.raises(RuntimeError,match='uncertain outcome'):api.json('Group original units',{'units':[]})
    assert hashes==[hashlib.sha256(file.read_bytes()).hexdigest() for file in [script,reference]]


def test_competing_api_worker_cannot_submit(tmp_path):
    settings=dict(preferences(),character_reference='');api=PlannerAPI(settings,transport=lambda *_:pytest.fail('Locked worker cannot submit'));api.ledger=UsageLedger(tmp_path,settings)
    with exclusive(tmp_path/'api-request.lock'):
        with pytest.raises(RuntimeError,match='already running'):api.json('Group',{'units':[]})
    assert api.ledger.totals()['requests']==0

@pytest.mark.skipif(os.name!='nt',reason='Windows readonly attribute')
def test_readonly_checkpoint_permissions_are_not_changed(tmp_path,monkeypatch):
    file=tmp_path/'job.json';cp.atomic(file,{'original':True});kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    kernel.GetFileAttributesW.argtypes=[wintypes.LPCWSTR];kernel.GetFileAttributesW.restype=wintypes.DWORD
    kernel.SetFileAttributesW.argtypes=[wintypes.LPCWSTR,wintypes.DWORD];kernel.SetFileAttributesW.restype=wintypes.BOOL
    original=kernel.GetFileAttributesW(str(file));assert kernel.SetFileAttributesW(str(file),original|1)
    monkeypatch.setattr(cp,'RETRY_TIMEOUT',.1)
    try:
        with pytest.raises(OSError):cp.atomic(file,{'replacement':True})
        assert kernel.GetFileAttributesW(str(file))&1 and cp.read(file)=={'original':True}
    finally:assert kernel.SetFileAttributesW(str(file),original)


def test_non_lock_failure_does_not_retry_or_delete_destination(tmp_path,monkeypatch):
    import errno
    file=tmp_path/'job.json';cp.atomic(file,{'original':True});calls=[]
    def disk_full(*args):calls.append(1);raise OSError(errno.ENOSPC,'offline simulated disk full')
    monkeypatch.setattr(cp,'_replace',disk_full)
    with pytest.raises(OSError):cp.atomic(file,{'completed':'retained'})
    assert len(calls)==1 and cp.read(file)=={'original':True} and list(tmp_path.glob('*.pending'))


def test_1175_is_retried_with_both_names_retained(tmp_path,monkeypatch):
    file=tmp_path/'batch.json';cp.atomic(file,{'completed':['001']});original=cp._replace;calls=[]
    def sharing(src,dst):
        calls.append(1)
        if len(calls)<4:
            assert cp.read(dst)=={'completed':['001']} and src.exists()
            error=OSError('ERROR_UNABLE_TO_REMOVE_REPLACED');error.winerror=1175
            raise error
        return original(src,dst)
    monkeypatch.setattr(cp,'_replace',sharing)
    cp.atomic(file,{'completed':['001'],'paused':True})
    assert len(calls)==4 and cp.read(file)=={'completed':['001'],'paused':True}


def test_persistent_1175_preserves_completed_checkpoint_and_durable_candidate(tmp_path,monkeypatch):
    file=tmp_path/'batch.json';cp.atomic(file,{'completed':['001']})
    def sharing(*args):
        error=OSError('ERROR_UNABLE_TO_REMOVE_REPLACED');error.winerror=1175;raise error
    monkeypatch.setattr(cp,'_replace',sharing);monkeypatch.setattr(cp,'RETRY_TIMEOUT',.1)
    start=time.monotonic()
    with pytest.raises(OSError):cp.atomic(file,{'completed':['001','002']})
    assert time.monotonic()-start<1 and cp.read(file)=={'completed':['001']}
    assert cp.read(next(tmp_path.glob('*.pending')))=={'completed':['001','002']}


@pytest.mark.parametrize('code',[1176,1177])
def test_partial_replace_errors_are_not_blindly_retried(tmp_path,monkeypatch,code):
    file=tmp_path/'job.json';cp.atomic(file,{'saved':True});calls=[]
    def partial(*args):
        calls.append(1);error=OSError('partial Windows replace outcome');error.winerror=code;raise error
    monkeypatch.setattr(cp,'_replace',partial)
    with pytest.raises(OSError):cp.atomic(file,{'next':True})
    assert len(calls)==1
