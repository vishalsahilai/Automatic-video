from __future__ import annotations

import importlib.util
import os
import platform
import shutil
import sys
from pathlib import Path

from .config import Settings


def run_doctor(settings: Settings) -> int:
    checks: list[tuple[str, str, str]] = []
    def add(status: str, name: str, detail: str) -> None: checks.append((status, name, detail))
    add("PASS" if (3, 10) <= sys.version_info[:2] < (3, 14) else "FAIL", "Python", platform.python_version() + " (requires 3.10-3.13)")
    add("PASS" if platform.system() == "Windows" else "WARN", "Platform", platform.platform() + " (production target is Windows 10/11 x64)")
    for name, executable in (("FFmpeg", settings.ffmpeg), ("ffprobe", settings.ffprobe)):
        add("PASS" if shutil.which(executable) or Path(executable).exists() else "FAIL", name, executable)
    for package in ("faster_whisper", "googleapiclient", "google_auth_oauthlib"):
        add("PASS" if importlib.util.find_spec(package) else "FAIL", package, "installed" if importlib.util.find_spec(package) else "run: pip install -e .")
    add("PASS", "CPU", f"{os.cpu_count() or 1} logical cores")
    try:
        import ctypes
        class MemoryStatus(ctypes.Structure):
            _fields_ = [("length", ctypes.c_ulong), ("memory_load", ctypes.c_ulong), ("total_phys", ctypes.c_ulonglong),
                        ("avail_phys", ctypes.c_ulonglong), ("total_page", ctypes.c_ulonglong), ("avail_page", ctypes.c_ulonglong),
                        ("total_virtual", ctypes.c_ulonglong), ("avail_virtual", ctypes.c_ulonglong), ("avail_extended", ctypes.c_ulonglong)]
        status = MemoryStatus(); status.length = ctypes.sizeof(status); ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status))
        add("PASS" if status.total_phys >= 8 * 1024**3 else "WARN", "RAM", f"{status.total_phys / 1024**3:.1f} GiB")
    except (AttributeError, OSError): add("WARN", "RAM", "automatic RAM detection is unavailable on this platform")
    settings.workspace.mkdir(parents=True, exist_ok=True)
    usage = shutil.disk_usage(settings.workspace)
    add("PASS" if usage.free >= 10 * 1024**3 else "WARN", "Disk", f"{usage.free / 1024**3:.1f} GiB free at {settings.workspace}")
    add("PASS" if settings.workspace.exists() else "FAIL", "Workspace", str(settings.workspace.resolve()))
    add("PASS" if settings.credentials_file.exists() else "WARN", "Google credentials", str(settings.credentials_file))
    add("PASS" if settings.token_file.exists() else "WARN", "Drive authentication", "token present" if settings.token_file.exists() else "run: money-atlas auth")
    if settings.slack_notifications_enabled:
        add("PASS" if settings.slack_webhook_url else "FAIL", "Slack notification",
            "webhook configured" if settings.slack_webhook_url else "set SLACK_WEBHOOK_URL in .env")
        add("PASS" if settings.slack_progress_enabled else "WARN", "Slack progress",
            f"milestones {settings.progress_milestone_values()}"
            if settings.slack_progress_enabled else "disabled; set SLACK_PROGRESS_ENABLED=true to enable")
    else:
        add("WARN", "Slack notification", "disabled; set SLACK_NOTIFICATIONS_ENABLED=true to enable")

    # Deepgram TTS (keys are counted but never printed or transmitted).
    tts_keys = settings.deepgram_api_keys()
    if settings.tts_enabled:
        add(
            "PASS" if tts_keys else "FAIL",
            "Deepgram TTS",
            (
                f"enabled; {len(tts_keys)} API key(s), model {settings.tts_model}"
                if tts_keys
                else "enabled but no API key is configured; set DEEPGRAM_API_KEY_1"
            ),
        )
    else:
        add("WARN", "Deepgram TTS", "disabled; set TTS_ENABLED=true to generate narration")

    add(
        "PASS" if settings.tts_endpoint.startswith("https://") else "FAIL",
        "TTS endpoint",
        settings.tts_endpoint,
    )
    if settings.tts_key_rotation_enabled:
        add(
            "PASS" if len(tts_keys) > 1 else "WARN",
            "TTS key rotation",
            (
                f"enabled across {len(tts_keys)} configured key(s)"
                if len(tts_keys) > 1
                else "enabled but only one key is configured"
            ),
        )
    else:
        add("WARN", "TTS key rotation", "disabled; only the first configured key will be used")
    add("PASS" if settings.captions_enabled else "WARN", "Animated captions",
        "enabled" if settings.captions_enabled else "disabled; set CAPTIONS_ENABLED=true to enable")
    add("PASS" if settings.delete_local_after_upload else "WARN", "Post-upload cleanup",
        "enabled; workspace project data will be deleted after confirmed upload"
        if settings.delete_local_after_upload else "disabled; set DELETE_LOCAL_AFTER_UPLOAD=true to enable")
    model_cache = Path.home() / ".cache" / "huggingface" / "hub"
    model_present = any(model_cache.glob(f"models--Systran--faster-whisper-{settings.whisper_model.replace('.en', '')}*")) if model_cache.exists() else False
    add("PASS" if model_present else "WARN", "Whisper model", f"{settings.whisper_model} {'cached' if model_present else 'downloads on first transcription'}")
    for status, name, detail in checks: print(f"{status:<4}  {name:<24} {detail}")
    failures = sum(status == "FAIL" for status, _, _ in checks)
    print(f"\nDoctor result: {failures} failure(s), {sum(status == 'WARN' for status, _, _ in checks)} warning(s)")
    return 1 if failures else 0
