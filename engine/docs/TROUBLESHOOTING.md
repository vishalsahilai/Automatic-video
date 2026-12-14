# Troubleshooting

## Doctor reports FFmpeg/ffprobe FAIL

Install with `winget install --id Gyan.FFmpeg -e`, reopen PowerShell, and verify `ffmpeg -version` and `ffprobe -version`. Alternatively set full executable paths in `.env`.

## PowerShell blocks activation

Run `Set-ExecutionPolicy -Scope Process Bypass`, then `.\.venv\Scripts\Activate.ps1`.

## faster-whisper cannot load a model

Verify internet access for the first download, free disk space, and that Python is 64-bit. Start with `small.en`/`cpu`/`int8`. If CPU instructions are incompatible, update Windows and install current wheels in a clean Python 3.11 environment.

## Alignment stops the pipeline

This is intentional. Open `workspace\PROJECT_ID\alignment\alignment_report.txt`. Check the listed missing/substituted words and timestamps. Fix `lines.txt` only if it is not the approved narration, replace the narration if it differs, or run `money-atlas transcribe PROJECT_ID --model medium.en --force`. Lower thresholds only after manually inspecting the report.

## Images are missing

The validation error lists every missing stem. Default names are `L001`, `L002`, and so on, with a supported extension. Never add duplicate extensions for one stem.

## Render stops halfway

Correct the reported media/disk problem and rerun `money-atlas render PROJECT_ID`. Valid segment/chunk fingerprints are reused. Use `--force` only if inputs or cache files were manually modified.

## Caption filter reports a font or libass problem

Confirm the selected font is installed for all users and the FFmpeg build includes libass (`ffmpeg -filters | Select-String ass`). Use `CAPTION_FONT=Arial` with the recommended Windows build.

## verify-sync reports low similarity

Confirm image mapping and inspect the listed lines at their timeline midpoint. For highly textured images with pan/zoom or `blur_pad`, a modestly lower `VERIFY_SSIM_THRESHOLD` may be justified after visual inspection. Wrong order, missing frames, or drift must be fixed rather than bypassed.

## Drive errors

Run `money-atlas auth` again. Confirm `DRIVE_ROOT_FOLDER_ID` points to `MoneyAtlas`, the account has edit access, Drive API is enabled, and the required folder names match exactly. Transient 429/5xx and network errors retry automatically.

