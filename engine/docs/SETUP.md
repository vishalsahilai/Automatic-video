# Windows setup

## Requirements

- Windows 10/11 x64
- Python 3.10–3.13 (3.11 recommended)
- FFmpeg and ffprobe on `PATH`
- CPU supporting the installed CTranslate2 wheel; 8 GB RAM minimum, 16 GB recommended
- Google account and OAuth Desktop credentials only for Drive commands

```powershell
winget install --id Python.Python.3.11 -e
winget install --id Gyan.FFmpeg -e
Expand-Archive .\money-atlas.zip -DestinationPath .
Set-Location .\money-atlas
py -3.11 -m venv .venv
Set-ExecutionPolicy -Scope Process Bypass
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip setuptools wheel
pip install -e .
Copy-Item .env.example .env
money-atlas doctor
```

If `winget` does not expose FFmpeg in the current terminal, close/reopen PowerShell or set `FFMPEG_PATH` and `FFPROBE_PATH` in `.env` to the full executable paths.

The default model is downloaded by faster-whisper on first use. Models are cached by Hugging Face outside the repository.

