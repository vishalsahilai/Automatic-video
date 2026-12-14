# 💰 Money Atlas

> A synchronization-first, Windows-native video generation system for finance and documentary YouTube videos. Money Atlas downloads narration, approved script lines, and matching images from Google Drive; transcribes and aligns speech locally; renders exact-frame visuals with smooth deterministic motion and animated captions; validates synchronization; uploads the final MP4; reports progress through Slack; and can securely remove the completed local project.

---

## 📋 Table of Contents

1. [Overview](#overview)
2. [System Architecture](#system-architecture)
3. [Core Principles](#core-principles)
4. [Features](#features)
5. [Complete Workflow](#complete-workflow)
6. [Google Drive Structure](#google-drive-structure)
7. [Local Workspace Structure](#local-workspace-structure)
8. [Project File Structure](#project-file-structure)
9. [Prerequisites](#prerequisites)
10. [Windows Installation](#windows-installation)
11. [Google Drive OAuth Setup](#google-drive-oauth-setup)
12. [Environment Variables](#environment-variables)
13. [Input File Rules](#input-file-rules)
14. [CLI Reference](#cli-reference)
15. [Canonical Audio](#canonical-audio)
16. [Local Transcription](#local-transcription)
17. [Script-to-Speech Alignment](#script-to-speech-alignment)
18. [Timeline Generation](#timeline-generation)
19. [Image Processing and Motion](#image-processing-and-motion)
20. [Animated Captions](#animated-captions)
21. [Rendering and Resume System](#rendering-and-resume-system)
22. [Progress and ETA](#progress-and-eta)
23. [Slack Notifications](#slack-notifications)
24. [Output Validation and Sync Verification](#output-validation-and-sync-verification)
25. [Google Drive Upload and Local Cleanup](#google-drive-upload-and-local-cleanup)
26. [Caching and Force Options](#caching-and-force-options)
27. [Error Handling](#error-handling)
28. [Common Workflows](#common-workflows)
29. [Troubleshooting](#troubleshooting)
30. [Testing](#testing)
31. [Safe ZIP Packaging](#safe-zip-packaging)
32. [Performance and Quality](#performance-and-quality)
33. [Security and Privacy](#security-and-privacy)
34. [Tech Stack](#tech-stack)
35. [Author](#author)

---

## Overview

**Money Atlas** converts one narration file, one approved `lines.txt` file, and one image per narration line into a finished documentary-style MP4.

The most important goal is **synchronization accuracy**. Images do not receive equal or guessed durations. A local `faster-whisper` model produces word timestamps from the narration. Money Atlas aligns those timestamps with the exact approved text and displays each image during the interval in which its associated words are spoken.

Google Drive is used only for storage:

- Input assets are downloaded from Drive.
- All transcription, alignment, timeline creation, rendering, captions, encoding, and verification happen locally.
- The validated MP4 and optional reports are uploaded back to Drive.
- No paid API is required for the core pipeline.

Money Atlas does **not** use cloud rendering, cloud transcription, Deepgram, the OpenAI Whisper API, n8n, Docker, WSL, Render, Railway, or an external video-rendering service.

---

## System Architecture

```text
┌──────────────────────────────────────────────────────────────┐
│                        Google Drive                          │
│  YouTube_Videos/Projects/PROJECT_ID/input                   │
│  ├── lines.txt                                              │
│  ├── narration audio                                       │
│  └── images/                                                │
└────────────────────────────┬─────────────────────────────────┘
                             │ Google Drive API v3 + OAuth 2.0
                             ▼
┌──────────────────────────────────────────────────────────────┐
│                  Local Windows Workspace                     │
│                                                              │
│  Validate assets → Canonical PCM audio → faster-whisper      │
│         ↓                    ↓                    ↓            │
│  Approved script     Word timestamps      Fingerprint cache  │
│         └────────────────────┬────────────────────┘            │
│                              ▼                                │
│               Monotonic sequence alignment                   │
│          normalization + insertions/deletions/substitutions   │
│                              ↓                                │
│                  Gap-free frame timeline                     │
│                              ↓                                │
│     Exact-frame image segments + subtle smooth motion        │
│                              ↓                                │
│       Chunk concatenation + optional animated ASS captions   │
│                              ↓                                │
│               Canonical narration muxed as AAC               │
│                              ↓                                │
│          ffprobe validation + decode + sync sampling         │
└────────────────────────────┬─────────────────────────────────┘
                             │ Resumable upload
                             ▼
┌──────────────────────────────────────────────────────────────┐
│                  Google Drive output/                        │
│  PROJECT_ID_final.mp4 + timeline.json + alignment report    │
└──────────────────────────────────────────────────────────────┘
                             │
                             ├── Slack progress/completion
                             └── Optional local project cleanup
```

---

## Core Principles

- **Approved script is the source of truth** — captions and image mapping always use `lines.txt`, never Whisper's transcription text.
- **Actual speech controls timing** — each visual boundary comes from local word timestamps.
- **One canonical audio master** — the same locally prepared WAV is used for transcription and final audio muxing.
- **Monotonic alignment** — matched words never move backward in time.
- **Unsafe alignment stops rendering** — low-quality timing is reported rather than silently accepted.
- **Exact frames, not approximate durations** — every segment is rendered and probed for its expected frame count.
- **Resume expensive work** — transcription, segments, and chunks use fingerprints and reusable cache files.
- **Google Drive is storage only** — CPU-intensive work stays on the Windows computer.
- **Secrets stay local** — credentials, OAuth tokens, webhook URLs, `.env`, and personal projects are excluded from packaging.

---

## Features

- **Local faster-whisper transcription** using CTranslate2, CPU, INT8, VAD, and word-level timestamps.
- **Configurable Whisper models** including `tiny`, `base`, `small`, `medium`, and `large-v3` variants supported by faster-whisper.
- **Robust normalization** for case, punctuation, apostrophes, Unicode dashes, contractions, numbers, percentages, currency, decimals, ordinals, and hyphenated words.
- **Needleman–Wunsch-style alignment** supporting matches, substitutions, insertions, deletions, and normalized one-to-many equivalence.
- **Global and per-line safety thresholds** with a detailed `alignment_report.txt`.
- **Gap-free and overlap-free timeline** with shared frame boundaries and no cumulative rounding drift.
- **Configurable image mapping** for `L001.png`, `001.png`, `scene_0001.png`, or another consistent pattern.
- **Mixed image aspect ratios** through `cover`, `contain`, and `blur_pad` modes.
- **Smooth deterministic motion** using subpixel cubic perspective interpolation and cosine easing.
- **Random-looking but repeatable motion selection** — approximately 40% of visuals receive a subtle centered zoom-in or zoom-out.
- **Short-segment motion reduction** to keep fast visual changes controlled.
- **Animated burned-in captions** using the exact approved text and timeline.
- **Frame-based terminal progress** with elapsed time, remaining time, and estimated finish time.
- **Slack start, milestone, and completion notifications** through a private Incoming Webhook.
- **Chunked rendering** for projects containing hundreds of images.
- **Segment and chunk resume support** after interrupted renders.
- **H.264/AAC MP4 output** with configurable resolution, FPS, CRF, and encoder preset.
- **Real output validation** using ffprobe and an FFmpeg decode smoke test.
- **Representative frame synchronization checks** using perceptual similarity against expected source images.
- **Google Drive API v3 download and resumable upload** with retry handling for transient failures.
- **Optional secure local cleanup** only after a confirmed Drive upload.
- **Professional CLI and doctor command** designed for Windows 10/11 x64.

---

## Complete Workflow

The primary command is:

```cmd
money-atlas run Video_1
```

It performs the following workflow automatically:

```text
1. Locate Video_1 beneath DRIVE_ROOT_FOLDER_ID/Projects
2. Download input assets when the local project is not present
3. Parse and validate lines.txt
4. Map every line to exactly one required image
5. Validate that exactly one narration audio file exists
6. Inspect media with ffprobe
7. Create or reuse canonical 24-bit PCM WAV audio
8. Download/load the selected faster-whisper model locally
9. Transcribe narration with word timestamps
10. Normalize the approved script and observed transcript
11. Run monotonic global sequence alignment
12. Write alignment.json and alignment_report.txt
13. Stop if global or per-line alignment is unsafe
14. Calculate speech-based visual boundaries
15. Quantize all boundaries into one shared frame vector
16. Save and validate timeline.json
17. Send Slack rendering-start notification when enabled
18. Render each image into its exact frame count
19. Apply deterministic subtle motion to selected images
20. Print frame-based progress and calculate ETA
21. Send configured Slack milestone updates
22. Concatenate rendered segments into resumable chunks
23. Concatenate chunks into one visual stream
24. Burn optional animated captions from lines.txt
25. Mux the canonical narration as AAC
26. Validate codecs, streams, dimensions, FPS, frames, and duration
27. Run a full decode smoke test
28. Compare representative video frames with expected images
29. Upload final MP4 and optional reports to Google Drive
30. Optionally delete workspace/Video_1 after confirmed upload
31. Send final Slack completion status
```

Typical terminal result:

```text
PROJECT: Video_1

✓ Assets downloaded: 268 files
✓ 266 lines parsed; 266 images validated
✓ Canonical audio prepared: 473.680s
✓ Local transcription complete: 1,542 words
✓ Alignment complete: 98.9% coverage
✓ Timeline validated: 14,210 frames
✓ Slack rendering-start notification sent
Rendering: 137/266 images
Progress: 51.8%
Elapsed: 00:34:12
Estimated remaining: 00:31:50
Estimated finish: 07:42 PM
✓ Video rendered and validated: Video_1_final.mp4
✓ Synchronization verified: 12 representative frames
✓ Outputs uploaded to Google Drive
✓ Local project data deleted after successful upload
✓ Slack completion notification sent
```

---

## Google Drive Structure

Money Atlas expects this exact hierarchy:

```text
My Drive/
└── YouTube_Videos/                    ← Copy this folder ID
    └── Projects/                      ← Required literal folder name
        └── Video_1/                   ← Project ID
            ├── input/                 ← Must be directly under Video_1
            │   ├── lines.txt
            │   ├── audio.wav
            │   └── images/
            │       ├── 001.png
            │       ├── 002.png
            │       └── ...
            └── output/                ← Created automatically if missing
```

Set the ID of **`YouTube_Videos`**, not `Projects`, `Video_1`, `input`, or `images`:

```env
DRIVE_ROOT_FOLDER_ID=YOUR_YOUTUBE_VIDEOS_FOLDER_ID
```

The program automatically looks for:

```text
DRIVE_ROOT_FOLDER_ID
└── Projects
    └── PROJECT_ID
        ├── input
        └── output
```

Therefore, the command for the example above is:

```cmd
money-atlas run Video_1
```

Do not use `YouTube_Videos`, `Projects`, `input`, or `Introduction` as the project ID unless that folder is itself a direct child of `Projects` and contains `input/` directly.

---

## Local Workspace Structure

Each Drive project is downloaded to a separate local folder:

```text
workspace/
└── Video_1/
    ├── input/
    │   ├── lines.txt
    │   ├── audio.wav
    │   └── images/
    │       ├── 001.png
    │       ├── 002.png
    │       └── ...
    ├── transcription/
    │   ├── canonical.wav
    │   ├── canonical.manifest.json
    │   └── whisper.json
    ├── alignment/
    │   ├── alignment.json
    │   └── alignment_report.txt
    ├── timing/
    │   └── timeline.json
    ├── render/
    │   ├── segments/
    │   │   ├── 000001.mp4
    │   │   ├── 000001.json
    │   │   └── ...
    │   ├── chunks/
    │   │   ├── chunk_0001.mp4
    │   │   ├── chunk_0001.json
    │   │   └── ...
    │   ├── captions.ass
    │   ├── visual.mp4
    │   ├── sync_report.json
    │   └── Video_1_final.mp4
    ├── logs/
    └── state.json
```

If `DELETE_LOCAL_AFTER_UPLOAD=true`, the complete `workspace\Video_1` folder is deleted only after output upload succeeds.

---

## Project File Structure

```text
money-atlas/
│
├── README.md                         ← Complete project guide
├── pyproject.toml                    ← Package metadata and dependencies
├── .env.example                     ← Safe configuration template
├── .gitignore                       ← Secret/cache/output exclusions
│
├── docs/
│   ├── ARCHITECTURE.md               ← Internal design details
│   ├── SETUP.md                      ← Installation guide
│   ├── GOOGLE_DRIVE_SETUP.md         ← OAuth and Drive instructions
│   └── TROUBLESHOOTING.md            ← Common failures and fixes
│
├── scripts/
│   ├── make_fixture_project.py       ← Offline seven-image golden fixture
│   └── package_zip.py                ← Secret-safe ZIP packaging
│
├── src/
│   └── money_atlas/
│       ├── __init__.py
│       ├── __main__.py
│       ├── cli.py                    ← Command-line interface
│       ├── config.py                 ← .env settings and validation
│       ├── doctor.py                 ← Installation diagnostics
│       ├── errors.py                 ← Permanent and retryable errors
│       ├── models.py                 ← Domain data structures
│       ├── ports.py                  ← Replaceable component protocols
│       ├── util.py                   ← Hashes, JSON, subprocess handling
│       ├── state.py                  ← Stage status tracking
│       ├── drive.py                  ← Google Drive API v3 adapter
│       ├── script_io.py              ← lines.txt parser and image mapping
│       ├── media.py                  ← FFmpeg/ffprobe wrapper
│       ├── transcription.py          ← faster-whisper adapter and cache
│       ├── normalization.py          ← Spoken-text normalization
│       ├── alignment.py              ← Monotonic DP alignment and report
│       ├── timing.py                 ← Shared frame timeline generation
│       ├── rendering.py              ← Exact-frame segment/chunk renderer
│       ├── captions.py               ← Animated ASS subtitle generation
│       ├── progress.py               ← Frame progress and ETA calculation
│       ├── notifications.py          ← Slack webhook messages and retries
│       ├── validation.py             ← MP4 and synchronization checks
│       └── pipeline.py               ← Full workflow orchestration
│
├── tests/
│   ├── unit/                         ← Parsing, alignment, cache, progress
│   ├── integration/                  ← Real FFmpeg and image-mode tests
│   └── e2e/                          ← Seven-image golden video render
│
└── workspace/
    └── .gitkeep
```

---

## Prerequisites

| Tool | Required Version / Notes |
|---|---|
| Windows | Windows 10 or Windows 11 x64 |
| Python | `3.10` through `3.13`; Python 3.11 or 3.12 recommended |
| FFmpeg | FFmpeg and ffprobe available on `PATH` |
| RAM | 8 GB minimum recommended; more helps larger Whisper models and 4K |
| Storage | At least 10 GB free; long 4K projects can require much more |
| Google account | Must have access to the configured Drive folder |
| Google Cloud project | Drive API enabled with Desktop OAuth credentials |
| Internet | Required for Drive, first model download, and Slack; rendering stays local |
| Slack | Optional; only an Incoming Webhook URL is needed |

> The default `small.en` model is practical for CPU-only Windows. `medium` and `large-v3` can improve difficult transcription but require substantially more RAM and time.

---

## Windows Installation

### Option A — Command Prompt (CMD)

Open CMD inside the extracted `money-atlas` folder:

```cmd
winget install --id Python.Python.3.12 -e
winget install --id Gyan.FFmpeg -e
```

Close and reopen CMD after installing FFmpeg so the updated `PATH` is loaded. Then run:

```cmd
cd C:\Users\YOUR_NAME\Desktop\money-atlas
py -3.12 -m venv venv
venv\Scripts\activate
python -m pip install --upgrade pip
pip install -e .
copy .env.example .env
money-atlas doctor
```

### Option B — PowerShell

```powershell
winget install --id Python.Python.3.12 -e
winget install --id Gyan.FFmpeg -e
Set-Location C:\Users\YOUR_NAME\Desktop\money-atlas
py -3.12 -m venv venv
Set-ExecutionPolicy -Scope Process Bypass
.\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -e .
Copy-Item .env.example .env
money-atlas doctor
```

### Activate the environment later

CMD:

```cmd
cd C:\Users\YOUR_NAME\Desktop\money-atlas
venv\Scripts\activate
```

PowerShell:

```powershell
Set-Location C:\Users\YOUR_NAME\Desktop\money-atlas
.\venv\Scripts\Activate.ps1
```

### Verify FFmpeg

```cmd
ffmpeg -version
ffprobe -version
money-atlas doctor
```

The doctor command checks Python, Windows, FFmpeg, ffprobe, faster-whisper, Google packages, CPU cores, RAM, disk space, workspace access, credentials, OAuth token, Slack configuration, caption configuration, cleanup configuration, and Whisper model cache status.

---

## Google Drive OAuth Setup

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project or select an existing project.
3. Open **APIs & Services → Library**.
4. Search for **Google Drive API** and enable it.
5. Open **APIs & Services → OAuth consent screen**.
6. Configure the application name and required consent information.
7. If the app is in Testing mode, add your own Google account as a test user.
8. Open **Credentials → Create Credentials → OAuth client ID**.
9. Select **Desktop app**.
10. Download the JSON file.
11. Rename it to `credentials.json`.
12. Place it beside `pyproject.toml`.
13. Put the `YouTube_Videos` folder ID in `.env`.
14. Authenticate:

```cmd
money-atlas auth
```

A browser opens. Sign in to the Google account that owns or can edit the Drive folder and approve access. Money Atlas stores the resulting local OAuth token in:

```text
token.json
```

Do not upload or share `credentials.json`, `token.json`, or `.env`.

To copy a Drive folder ID, open the folder in your browser:

```text
https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp
                                       └──────────────┘
                                           Folder ID
```

---

## Environment Variables

Copy `.env.example` to `.env`, then edit `.env`.

```env
# ── Local workspace and Google Drive ──
MONEY_ATLAS_WORKSPACE=workspace
DRIVE_ROOT_FOLDER_ID=YOUR_YOUTUBE_VIDEOS_FOLDER_ID
GOOGLE_CREDENTIALS_FILE=credentials.json
GOOGLE_TOKEN_FILE=token.json
DRIVE_UPLOAD_TIMELINE=true
DRIVE_UPLOAD_REPORT=true

# ── Local faster-whisper transcription ──
WHISPER_MODEL=small.en
WHISPER_DEVICE=cpu
WHISPER_COMPUTE_TYPE=int8
WHISPER_VAD=true
WHISPER_LANGUAGE=en

# ── Alignment safety ──
ALIGNMENT_GLOBAL_COVERAGE=0.85
ALIGNMENT_LINE_COVERAGE=0.60
ALIGNMENT_MAX_LINE_SECONDS=30
ALIGNMENT_MIN_LINE_SECONDS=0.20
TIMELINE_LEAD_IN=first
TIMELINE_TAIL=last

# ── FFmpeg rendering ──
FFMPEG_PATH=ffmpeg
FFPROBE_PATH=ffprobe
VIDEO_WIDTH=1920
VIDEO_HEIGHT=1080
VIDEO_FPS=30
VIDEO_CRF=18
VIDEO_PRESET=medium
IMAGE_MODE=cover
IMAGE_PATTERN=L{number:03d}
RENDER_CHUNK_SIZE=24
LOW_RESOLUTION_WARNING_RATIO=0.75

# ── Subtle deterministic motion ──
MOTION_ENABLED=true
MOTION_INTENSITY=0.35
MOTION_SEED=money-atlas

# ── Animated captions ──
CAPTIONS_ENABLED=false
CAPTION_FONT=Arial
CAPTION_FONT_SIZE=56
CAPTION_COLOR=&H00FFFFFF
CAPTION_OUTLINE_COLOR=&H00000000
CAPTION_OUTLINE=3
CAPTION_SHADOW=0
CAPTION_BOLD=true
CAPTION_ITALIC=true
CAPTION_POSITION=bottom
CAPTION_MARGIN_V=40
CAPTION_MAX_CHARS=110
CAPTION_MAX_ROWS=1
CAPTION_ANIMATION_ENABLED=true
CAPTION_BLUR=7
CAPTION_FADE_IN_MS=180
CAPTION_FADE_OUT_MS=100
CAPTION_SCALE_START=96

# ── Slack notifications ──
SLACK_NOTIFICATIONS_ENABLED=false
SLACK_WEBHOOK_URL=
SLACK_TIMEOUT_SECONDS=10
SLACK_RETRIES=3

# ── Terminal progress, ETA, and Slack milestones ──
PROGRESS_ENABLED=true
PROGRESS_UPDATE_SECONDS=2
SLACK_PROGRESS_ENABLED=false
SLACK_PROGRESS_MILESTONES=25,50,75
SLACK_PROGRESS_MIN_INTERVAL_SECONDS=600
ETA_WARMUP_SEGMENTS=8

# ── Delete local project only after confirmed upload ──
DELETE_LOCAL_AFTER_UPLOAD=false

# ── Output and synchronization validation ──
VERIFY_SYNC_SAMPLES=12
VERIFY_SSIM_THRESHOLD=0.30
DURATION_TOLERANCE_SECONDS=0.12
```

### Important image-pattern examples

| Image filenames | Setting |
|---|---|
| `L001.png`, `L002.png` | `IMAGE_PATTERN=L{number:03d}` |
| `001.png`, `002.png` | `IMAGE_PATTERN={number:03d}` |
| `01.png`, `02.png` | `IMAGE_PATTERN={number:02d}` |
| `scene_0001.png` | `IMAGE_PATTERN=scene_{number:04d}` |

Do not include the extension in `IMAGE_PATTERN`. Money Atlas searches supported image extensions automatically.

### Full HD and 4K

Default Full HD:

```env
VIDEO_WIDTH=1920
VIDEO_HEIGHT=1080
VIDEO_FPS=30
VIDEO_CRF=18
VIDEO_PRESET=medium
```

High-quality 4K:

```env
VIDEO_WIDTH=3840
VIDEO_HEIGHT=2160
VIDEO_FPS=30
VIDEO_CRF=16
VIDEO_PRESET=medium
```

4K is supported but will take significantly longer and use more temporary disk space. Images smaller than the output resolution are upscaled and reported as warnings, not errors.

---

## Input File Rules

### `lines.txt`

Valid examples:

```text
LINE 01: "Imagine you finally get"
LINE 002: “the email you've been waiting for”
LINE 03: "Your boss is giving you a 10% raise."
```

Supported:

- `LINE 01`, `LINE 001`, or another zero-padding width.
- Straight paired quotes: `"text"`.
- Curly paired quotes: `“text”`.
- Straight or curly apostrophes inside text.
- Blank physical lines between entries.
- Trailing whitespace.

Rejected with exact physical-line diagnostics:

- Duplicate line numbers.
- Missing numbers or numbering gaps.
- Numbering that does not begin at 1.
- Empty approved text.
- Malformed syntax.
- Unterminated quotes.
- Mismatched straight and curly quote styles.

Example invalid line:

```text
LINE 08: "hitting your bank account"S
```

Correct version:

```text
LINE 08: "hitting your bank account"
```

### Narration audio

Keep exactly one supported narration file directly inside `input/`:

- `.wav`
- `.mp3`
- `.m4a`
- `.aac`
- `.flac`
- `.ogg`

WAV is fully supported. Money Atlas rejects zero or multiple narration files because choosing the wrong audio silently would break synchronization.

### Images

Supported formats:

- PNG
- JPEG/JPG
- WebP
- BMP
- TIFF

Exactly one image must map to every approved line. If five images are missing, all five are listed in one error. Money Atlas never substitutes a similarly named image.

---

## CLI Reference

### Installation and account commands

```cmd
money-atlas doctor
money-atlas auth
money-atlas list-projects
```

### Project commands

```cmd
money-atlas download PROJECT_ID
money-atlas validate PROJECT_ID
money-atlas transcribe PROJECT_ID
money-atlas align PROJECT_ID
money-atlas timeline PROJECT_ID
money-atlas render PROJECT_ID
money-atlas run PROJECT_ID
money-atlas verify-sync PROJECT_ID
money-atlas upload PROJECT_ID
money-atlas state PROJECT_ID
money-atlas clean PROJECT_ID
```

### Useful options

| Option | Commands | Purpose |
|---|---|---|
| `--verbose` | Global; place before command | More detailed logging |
| `--env-file PATH` | Global; place before command | Load another environment file |
| `--dry-run` | Project commands | Avoid Drive upload/download and Slack delivery while showing intended remote action |
| `--force` | `transcribe`, `render`, `run` | Force applicable expensive stages |
| `--force-transcription` | `run` | Ignore cached `whisper.json` |
| `--force-render` | `run` | Rebuild visual segments/chunks/final output |
| `--skip-transcription` | `run` | Reuse an existing valid `whisper.json` |
| `--skip-upload` | `run` | Keep result local and do not delete project data |
| `--captions` | `render`, `run` | Enable captions for this command |
| `--no-captions` | `render`, `run` | Disable captions for this command |
| `--model MODEL` | `transcribe`, `run` | Override configured Whisper model |
| `--fps NUMBER` | `render`, `run` | Override output FPS |
| `--crf NUMBER` | `render`, `run` | Override H.264 CRF |

Global options must appear before the subcommand:

```cmd
money-atlas --verbose run Video_1
money-atlas --env-file production.env run Video_1
```

---

## Canonical Audio

Money Atlas first inspects the supplied narration with ffprobe and creates:

```text
workspace\PROJECT_ID\transcription\canonical.wav
```

The canonical file uses lossless 24-bit PCM (`pcm_s24le`) while preserving the detected source sample rate and channel layout as faithfully as practical.

That same canonical WAV is used for:

1. Local faster-whisper transcription.
2. Final video narration muxing.

This prevents timing differences caused by transcribing one decode of the source and muxing a separately decoded version. A manifest fingerprint allows unchanged canonical audio to be reused.

---

## Local Transcription

Default configuration:

```env
WHISPER_MODEL=small.en
WHISPER_DEVICE=cpu
WHISPER_COMPUTE_TYPE=int8
WHISPER_VAD=true
WHISPER_LANGUAGE=en
```

The transcription command is:

```cmd
money-atlas transcribe Video_1
```

The first run downloads the selected faster-whisper model from Hugging Face. Later runs reuse the model cache.

Money Atlas requests:

- Word-level timestamps.
- Beam size 5.
- Voice activity detection when enabled.
- Previous-text conditioning.
- Local CPU/CTranslate2 inference.

The result is cached at:

```text
workspace\Video_1\transcription\whisper.json
```

Its fingerprint includes:

- Canonical audio SHA-256.
- Whisper model.
- Device.
- Compute type.
- VAD setting.
- Language.
- Timestamp schema version.

Changing CRF or caption style does not retranscribe. Changing the audio or Whisper model does.

---

## Script-to-Speech Alignment

Whisper may hear spoken language differently from the approved script:

```text
Approved: 10%
Observed: ten percent

Approved: $50,000
Observed: fifty thousand dollars

Approved: 3.5
Observed: three point five

Approved: you're
Observed: you are

Approved: fast-forward
Observed: fast forward
```

Money Atlas normalizes both sequences before alignment. It supports:

- Case and punctuation removal.
- Straight/curly apostrophe normalization.
- Unicode dash normalization.
- Common English contraction expansion.
- Integers and large numbers.
- Percentages.
- Dollar currency expressions.
- Decimals.
- Ordinals.
- Hyphenated words.

A banded dynamic-programming sequence alignment then handles:

- Exact matches.
- Similar substitutions.
- Missing expected words.
- Extra observed words.
- Insertions and deletions.
- Expanded one-to-many normalized forms.
- Strict monotonic order.

The alignment stage writes:

```text
alignment\alignment.json
alignment\alignment_report.txt
```

The report includes every line, exact approved text, matched words, coverage, missing words, substitutions, start time, and end time.

Example:

```text
L027
Expected:
"the cost of housing"

Matched:
"the cost housing"

Coverage:
75.0%

Problem:
missing: of

Start:
00:00:42.180

End:
00:00:44.010
```

Rendering stops when global coverage is below `ALIGNMENT_GLOBAL_COVERAGE` or a line is below `ALIGNMENT_LINE_COVERAGE`.

---

## Timeline Generation

Money Atlas uses actual aligned word timestamps to create visual boundaries.

- If a natural pause exists between two lines, the boundary is placed at the midpoint of the pause.
- If estimated word intervals overlap, the next line's start is used safely.
- Lead-in and tail behavior can hold the first/last image or use black frames.
- Extremely short intervals are preserved and reported rather than randomly stretched.

All time boundaries are converted into one shared integer frame-boundary vector. Money Atlas does not independently round every segment.

This invariant is enforced:

```text
segment N end frame = segment N+1 start frame
```

Example `timeline.json`:

```json
{
  "schema_version": 1,
  "project_id": "Video_1",
  "fps": 30,
  "audio_duration": 473.68,
  "total_frames": 14210,
  "entries": [
    {
      "line_id": "L001",
      "image": "images/001.png",
      "text": "Imagine you finally get",
      "start": 0.0,
      "end": 1.4,
      "start_frame": 0,
      "end_frame": 42,
      "coverage": 1.0
    }
  ]
}
```

The resulting timeline is monotonic, gap-free, overlap-free, frame-quantized, and constrained to the canonical audio duration.

---

## Image Processing and Motion

### Image fitting modes

| Mode | Behaviour |
|---|---|
| `cover` | Fills the canvas; crops excess edges while preserving aspect ratio |
| `contain` | Fits the complete image; adds black padding where required |
| `blur_pad` | Adds a blurred full-canvas background behind the contained image |

Portrait, square, landscape, and mixed-resolution inputs are supported. Low-resolution sources produce warnings when below the configured output-size ratio.

### Smooth deterministic motion

When enabled, Money Atlas chooses motion using a SHA-256 value derived from:

```text
MOTION_SEED + PROJECT_ID + LINE_ID
```

This makes selection random-looking but repeatable. The same project and seed render the same motion choices every time.

Current motion behavior:

- Approximately 40% of image segments receive motion.
- Selected segments use either a centered zoom-in or centered zoom-out.
- Other segments remain still.
- Short segments automatically receive less zoom.
- Zoom amount is controlled by `MOTION_INTENSITY`.
- Motion follows a cosine ease rather than a linear jump.
- FFmpeg's perspective filter evaluates subpixel coordinates per frame with cubic interpolation.

This fixed-canvas approach avoids integer crop-position jumps that make zoom effects shake.

Recommended subtle setting:

```env
MOTION_ENABLED=true
MOTION_INTENSITY=0.35
MOTION_SEED=money-atlas
```

---

## Animated Captions

Captions always use:

- Exact approved text from `lines.txt`.
- Exact start/end timing from `timeline.json`.
- ASS/libass rendering through FFmpeg.

The entrance animation starts slightly smaller and blurred, then becomes crisp white at full scale. Fade durations are reduced automatically for extremely short caption intervals.

Recommended single-line caption style:

```env
CAPTIONS_ENABLED=true
CAPTION_FONT=Arial
CAPTION_FONT_SIZE=56
CAPTION_COLOR=&H00FFFFFF
CAPTION_OUTLINE_COLOR=&H00000000
CAPTION_OUTLINE=3
CAPTION_SHADOW=0
CAPTION_BOLD=true
CAPTION_ITALIC=true
CAPTION_POSITION=bottom
CAPTION_MARGIN_V=40
CAPTION_MAX_CHARS=110
CAPTION_MAX_ROWS=1
CAPTION_ANIMATION_ENABLED=true
CAPTION_BLUR=7
CAPTION_FADE_IN_MS=180
CAPTION_FADE_OUT_MS=100
CAPTION_SCALE_START=96
```

Caption positioning rules when `CAPTION_POSITION=bottom`:

- Increase `CAPTION_MARGIN_V` to move captions upward.
- Decrease `CAPTION_MARGIN_V` to move captions downward.

Examples:

```env
CAPTION_MARGIN_V=25    # closer to bottom
CAPTION_MARGIN_V=40    # slightly higher
CAPTION_MARGIN_V=60    # higher again
```

To force caption changes into a new render:

```cmd
money-atlas run Video_1 --captions --force-render --skip-upload
```

---

## Rendering and Resume System

Money Atlas renders each timeline entry into an individual H.264 segment with exactly:

```text
end_frame - start_frame
```

frames.

The renderer:

1. Creates an exact output-size canvas.
2. Applies the selected fit mode.
3. Applies optional smooth motion.
4. Trims by exact frame count.
5. Resets timestamps to the requested FPS.
6. Encodes H.264/YUV420P.
7. Probes the completed segment.
8. Stops if the actual frame count differs from the timeline.

Segments are grouped into chunks controlled by:

```env
RENDER_CHUNK_SIZE=24
```

Chunks are concatenated with FFmpeg's concat demuxer. The final visual stream is then combined with canonical narration. If captions are disabled, the visual stream can be copied during final mux. If captions are enabled, the video is re-encoded while the ASS subtitles are burned in.

This design avoids one enormous FFmpeg filtergraph and permits interrupted work to resume from valid segment/chunk fingerprints.

---

## Progress and ETA

Terminal progress is enabled with:

```env
PROGRESS_ENABLED=true
PROGRESS_UPDATE_SECONDS=2
ETA_WARMUP_SEGMENTS=8
```

Example:

```text
Rendering: 137/266 images
Progress: 51.8%
Elapsed: 00:34:12
Estimated remaining: 00:31:50
Estimated finish: 07:42 PM
```

Important behavior:

- Percentage is calculated from completed timeline frames, not simply image count.
- ETA begins after the configured number of newly rendered segments.
- Cached segments advance overall progress but are excluded from speed measurement.
- ETA is an estimate and becomes more stable as additional segments complete.
- Segment rendering reaches 100% before final chunk concatenation, caption burn-in, muxing, validation, and upload finish.

---

## Slack Notifications

Money Atlas uses a Slack **Incoming Webhook**. No bot token, signing secret, client secret, or channel ID is required.

### Slack setup

1. Create or open a Slack workspace.
2. Create a channel such as `#money-atlas`.
3. Visit [api.slack.com/apps](https://api.slack.com/apps).
4. Select **Create New App → From scratch**.
5. Name it `Money Atlas` and select your workspace.
6. Open **Incoming Webhooks**.
7. Enable Incoming Webhooks.
8. Select **Add New Webhook to Workspace**.
9. Choose the desired channel and select **Allow**.
10. Copy the generated URL into `.env`.

```env
SLACK_NOTIFICATIONS_ENABLED=true
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/REPLACE/WITH/YOUR_WEBHOOK
SLACK_TIMEOUT_SECONDS=10
SLACK_RETRIES=3

SLACK_PROGRESS_ENABLED=true
SLACK_PROGRESS_MILESTONES=25,50,75
SLACK_PROGRESS_MIN_INTERVAL_SECONDS=600
```

Do not remove `SLACK_TIMEOUT_SECONDS` or `SLACK_RETRIES`. They control network timeout and retry behavior.

### Messages

Start:

```text
🚀 Money Atlas rendering started

Project: Video_1
Resolution: 3840×2160
Segments: 266
Video duration: 00:07:54
Estimated time: Calculating…
```

Milestone:

```text
⏳ Money Atlas rendering update

Project: Video_1
Progress: 51.8%
Elapsed: 00:34:12
Estimated remaining: 00:31:50
```

Completion:

```text
✅ Money Atlas video completed

Project: Video_1
Progress: 100%
Duration: 00:07:54
Output: 3840×2160 at 30 FPS
Delivery: Uploaded to Google Drive
Local files: Deleted
```

`SLACK_PROGRESS_MIN_INTERVAL_SECONDS=600` prevents progress messages from arriving less than 10 minutes apart. A short render may therefore receive only start and completion messages.

To send every configured milestone even when the render is fast:

```env
SLACK_PROGRESS_MIN_INTERVAL_SECONDS=0
```

Slack failures are reported as warnings and do not invalidate an already rendered video.

---

## Output Validation and Sync Verification

After rendering, Money Atlas verifies:

- MP4 container opens successfully.
- Exactly one video stream exists.
- Exactly one audio stream exists.
- Video codec is H.264.
- Audio codec is AAC.
- Dimensions match configured width and height.
- FPS matches configured FPS.
- Frame count is non-zero and exactly matches `timeline.total_frames`.
- Container duration matches the frame timeline within configured tolerance.
- The complete video decodes without FFmpeg errors.
- Timeline starts at frame zero and ends at total frames.
- Neighboring segments have no gaps or overlaps.

The `verify-sync` stage selects representative timeline entries across the project. At each selected segment midpoint it compares the rendered frame with the expected source image using FFmpeg SSIM after applying the configured fit mode.

This is designed to catch:

- `L001` displayed during `L002`.
- Missing segments.
- Duplicated segments.
- Wrong image order.
- Frame drift.
- Incorrect cached output.

Run manually:

```cmd
money-atlas verify-sync Video_1
```

The result is saved in:

```text
workspace\Video_1\render\sync_report.json
```

---

## Google Drive Upload and Local Cleanup

The upload stage sends:

- `PROJECT_ID_final.mp4`
- `timeline.json` when `DRIVE_UPLOAD_TIMELINE=true`
- `alignment_report.txt` when `DRIVE_UPLOAD_REPORT=true`

Existing Drive files with the same names are updated; missing files are created. Upload uses Google Drive API v3 resumable media upload and retries transient network/429/5xx failures.

Enable cleanup with:

```env
DELETE_LOCAL_AFTER_UPLOAD=true
```

Safety order:

```text
Validate final video
      ↓
Verify synchronization
      ↓
Upload outputs successfully to Google Drive
      ↓
Save final metadata in memory
      ↓
Delete only workspace/PROJECT_ID
      ↓
Send final Slack message with Local files: Deleted
```

Money Atlas refuses cleanup unless the target is a direct child of the configured workspace and its name exactly matches the project ID.

Local data is preserved when:

- Upload fails.
- `--skip-upload` is used.
- `DELETE_LOCAL_AFTER_UPLOAD=false`.
- A dry run is used.

---

## Caching and Force Options

### Download cache

Drive-provided size and MD5 are compared with local files. Unchanged assets are reused.

### Canonical audio cache

Depends on source audio bytes, codec target, sample rate, and channels.

### Transcription cache

Depends on audio hash, Whisper model, device, compute type, VAD, language, and timestamp schema.

### Segment cache

Depends on image bytes, timeline entry, dimensions, FPS, CRF, preset, fit mode, motion settings, motion seed, and renderer version.

### Chunk cache

Depends on hashes of all member segments.

Common force commands:

```cmd
money-atlas transcribe Video_1 --force
money-atlas render Video_1 --force --captions
money-atlas run Video_1 --force-transcription
money-atlas run Video_1 --force-render --captions
money-atlas run Video_1 --force
```

Use the narrowest force option that matches the change:

| Change | Recommended action |
|---|---|
| Only CRF/preset/resolution changed | `--force-render` |
| Caption size/position/style changed | `--force-render --captions` |
| Image file changed | Render fingerprint normally detects it; use `--force-render` if manually modifying cache |
| Narration audio changed | Normal run retranscribes because fingerprint changes |
| Whisper model changed | `--model MODEL --force-transcription` |
| `lines.txt` corrected | Rerun alignment, timeline, and rendering; full `run` is simplest |

---

## Error Handling

Money Atlas separates errors into two categories.

### PermanentError

Retrying without correcting input/configuration will not help:

- Malformed `lines.txt`.
- Duplicate or missing line numbers.
- Missing images.
- Multiple matching images.
- Missing FFmpeg.
- Invalid `.env` values.
- Missing/invalid credentials.
- Unsafe alignment.
- Invalid final media.

### RetryableError

A retry may succeed:

- Temporary Drive failure.
- Network timeout.
- Slack rate limit or 5xx response.
- Temporary filesystem problem.

Every Money Atlas error follows this format:

```text
FAIL  WHAT happened
Why: WHY it happened
How to fix: ACTION to correct it
```

---

## Common Workflows

### Process a complete new Drive project

```cmd
cd C:\Users\YOUR_NAME\Desktop\money-atlas
venv\Scripts\activate
money-atlas doctor
money-atlas list-projects
money-atlas run Video_1
```

### Force the latest Drive assets to download first

```cmd
money-atlas download Video_1
money-atlas run Video_1
```

### Test locally without upload or deletion

```cmd
money-atlas run Video_1 --captions --skip-upload
```

### Change only caption style and rerender

```cmd
money-atlas run Video_1 --captions --force-render --skip-upload
```

### Render in 4K

Set in `.env`:

```env
VIDEO_WIDTH=3840
VIDEO_HEIGHT=2160
VIDEO_CRF=16
VIDEO_PRESET=medium
```

Then run:

```cmd
money-atlas run Video_1 --captions --force-render
```

### Inspect unsafe alignment

```cmd
type workspace\Video_1\alignment\alignment_report.txt
```

Then correct `lines.txt` or narration, or try:

```cmd
money-atlas transcribe Video_1 --model small.en --force
money-atlas align Video_1
```

### Resume an interrupted render

Run the same command again without deleting the workspace:

```cmd
money-atlas run Video_1 --captions
```

Valid cached segments and chunks are reused automatically.

### View state

```cmd
money-atlas state Video_1
```

### Clean derived files but preserve downloaded input

```cmd
money-atlas clean Video_1
```

---

## Troubleshooting

### `'money-atlas' is not recognized`

Activate the correct virtual environment and reinstall editable package metadata:

```cmd
venv\Scripts\activate
pip install -e .
money-atlas doctor
```

### `ffmpeg` or `ffprobe` is not recognized

Close and reopen CMD after `winget` installation:

```cmd
winget install --id Gyan.FFmpeg -e
```

Alternatively set full executable paths in `.env`:

```env
FFMPEG_PATH=C:\path\to\ffmpeg.exe
FFPROBE_PATH=C:\path\to\ffprobe.exe
```

### Drive folder was not found: `input`

`input/` must be directly inside the project folder:

```text
Projects/Video_1/input
```

Not:

```text
Projects/Video_1/Introduction/input
```

### All images are reported missing

Check filenames and `IMAGE_PATTERN`.

For `001.png`, `002.png`, and `003.png`:

```env
IMAGE_PATTERN={number:03d}
```

For `L001.png`, `L002.png`, and `L003.png`:

```env
IMAGE_PATTERN=L{number:03d}
```

Then explicitly refresh Drive assets:

```cmd
money-atlas download Video_1
money-atlas validate Video_1
```

### Low-resolution image warnings

Warnings such as `1376x768` for a `1920x1080` or 4K output do not stop rendering. FFmpeg upscales the image, but it cannot recreate missing source detail. Use higher-resolution source images for the sharpest result.

### Alignment safety threshold was not met

Open:

```cmd
type workspace\Video_1\alignment\alignment_report.txt
```

Check the lines below the configured per-line threshold. Small Whisper spelling differences may be harmless, but the system stops so you can confirm them instead of rendering silently incorrect timing.

Try the model that performs best for your voice. A larger model is not guaranteed to produce higher coverage for every recording.

### Hugging Face symlink warning on Windows

The model still downloads and works. Windows uses more cache disk space when symlinks are unavailable. Enable Windows Developer Mode to permit symlinks or suppress only the warning with the documented Hugging Face environment option.

### Final frame-count mismatch

Do not change FFmpeg versions only because of this message. First force a clean renderer rebuild:

```cmd
money-atlas run Video_1 --force-render
```

If it persists, inspect FFmpeg diagnostics and confirm the current `rendering.py` is installed with:

```cmd
pip install -e .
```

### Captions are too high or too low

With bottom alignment:

```env
CAPTION_MARGIN_V=25    # lower
CAPTION_MARGIN_V=40    # slightly higher
CAPTION_MARGIN_V=60    # higher
```

### Captions wrap onto two lines

Use:

```env
CAPTION_FONT_SIZE=56
CAPTION_MAX_CHARS=110
CAPTION_MAX_ROWS=1
```

If an unusually long approved line still does not fit, reduce `CAPTION_FONT_SIZE` or divide that narration into shorter approved lines with matching images.

### Slack completion arrives but no milestone updates arrive

Check:

```env
SLACK_NOTIFICATIONS_ENABLED=true
SLACK_PROGRESS_ENABLED=true
```

For short tests, use:

```env
SLACK_PROGRESS_MIN_INTERVAL_SECONDS=0
```

### Drive upload succeeded but cleanup failed

Close video players, Explorer preview panes, editing software, or antivirus processes holding files under `workspace\PROJECT_ID`, then delete only that project folder manually.

### Sync verification reports low similarity

Confirm image mapping first. Strong zoom, highly textured images, or `blur_pad` can lower SSIM. Only reduce `VERIFY_SSIM_THRESHOLD` after visually confirming the correct image is displayed at the reported line.

---

## Testing

The complete test suite contains unit, integration, and end-to-end coverage for:

- `lines.txt` parsing and failures.
- Image mapping and missing-image aggregation.
- Numbers, currency, percentages, decimals, ordinals, and contractions.
- Sequence alignment and unsafe alignment reports.
- Timeline generation and shared frame quantization.
- Motion determinism and short-segment reduction.
- Animated ASS caption generation.
- FFmpeg probing and canonical audio.
- Portrait image rendering in all fit modes.
- Cache fingerprints and Drive retry behavior.
- Slack payloads and retries.
- Frame-based progress, ETA, cached-segment handling, and milestones.
- Secure local project cleanup.
- Real seven-image video rendering, muxing, validation, and sync verification.

Run on Windows PowerShell:

```powershell
$env:PYTHONPATH = "$PWD\src"
python -m unittest discover -s tests -p "test_*.py" -v
```

Run on CMD:

```cmd
set PYTHONPATH=%CD%\src
python -m unittest discover -s tests -p "test_*.py" -v
```

The current validated suite contains **26 passing tests**, including a real FFmpeg end-to-end render. Normal tests do not require Google credentials or a downloaded Whisper model.

---

## Safe ZIP Packaging

Create the distributable archive:

```cmd
python scripts\package_zip.py --output ..\money-atlas.zip
```

The packaging allowlist/exclusion logic prevents these items from entering the ZIP:

- `.env`
- `credentials.json`
- `token.json`
- Virtual environments.
- Git metadata.
- Python caches.
- Test caches.
- Log files.
- MP4 files.
- Partial downloads.
- Existing ZIP files.
- All workspace project data except `workspace/.gitkeep`.

The archive contains one top-level `money-atlas/` folder.

---

## Performance and Quality

### Practical CPU configuration

```env
WHISPER_MODEL=small.en
WHISPER_DEVICE=cpu
WHISPER_COMPUTE_TYPE=int8
VIDEO_WIDTH=1920
VIDEO_HEIGHT=1080
VIDEO_FPS=30
VIDEO_CRF=18
VIDEO_PRESET=medium
```

### Higher-quality 4K configuration

```env
VIDEO_WIDTH=3840
VIDEO_HEIGHT=2160
VIDEO_FPS=30
VIDEO_CRF=16
VIDEO_PRESET=medium
```

### Performance notes

- Whisper time depends on CPU, model size, and narration duration.
- Rendering time depends heavily on resolution, CRF, preset, motion, captions, and CPU.
- 4K has four times the pixels of 1080p and can take several times longer.
- Caption burn-in requires final video re-encoding.
- `preset=slow` may reduce file size at similar quality but takes longer.
- Lower CRF improves quality and increases size/encoding cost.
- CRF changes do not affect synchronization or trigger retranscription.
- Larger chunk sizes reduce concat overhead but do not change the frame timeline.
- Keep substantial free disk space because exact-frame segments exist before final concatenation.

Accuracy is intentionally prioritized over maximum speed.

---

## Security and Privacy

- Google OAuth credentials are never hard-coded.
- Slack webhook URLs are never hard-coded.
- Subprocesses use argument arrays instead of unsafe shell command construction.
- Drive downloads use temporary `.part` files before atomic replacement.
- JSON state writes use temporary files before replacement.
- Remote Drive failures retry only when classified as transient.
- Local cleanup validates the exact project directory before deletion.
- Failed or skipped uploads never trigger cleanup.
- Packaging excludes credentials, tokens, `.env`, videos, logs, and personal workspace data.
- Transcription and video rendering happen locally.

Never commit or share:

```text
.env
credentials.json
token.json
SLACK_WEBHOOK_URL
workspace/PROJECT_ID/
```

---

## Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| Application | Python 3.10–3.13 | Main orchestration and CLI |
| Packaging | setuptools + `pyproject.toml` | Editable installation and command entry point |
| Media Engine | FFmpeg | Image processing, motion, H.264, AAC, captions, concatenation |
| Media Inspection | ffprobe | Duration, streams, codecs, dimensions, FPS, frame count |
| Speech Recognition | faster-whisper | Local transcription and word timestamps |
| Inference Runtime | CTranslate2 | Efficient CPU INT8 Whisper execution |
| Alignment | Custom Python dynamic programming | Monotonic script/transcript mapping |
| Captions | ASS/libass | Styled animated burned-in subtitles |
| Remote Storage | Google Drive API v3 | Project download and output upload |
| Authentication | OAuth 2.0 Installed App | Local desktop Google authorization |
| Notifications | Slack Incoming Webhooks | Start, progress, and completion messages |
| Validation | FFmpeg + ffprobe + SSIM | Container, decode, frame, and visual sync checks |
| Tests | unittest + real FFmpeg fixture | Unit, integration, and end-to-end verification |

---

## Author

**Vishal Sahil** — AI Automation Engineer

- 🌐 [vishalsahilai.vercel.app](https://vishalsahilai.vercel.app)
- 🐙 [github.com/vishalsahilai](https://github.com/vishalsahilai)
- 📧 vishalsahilofficial@gmail.com

---

## License

No explicit license file is currently included. Add a license before distributing the source for public reuse.

> Built for synchronization-accurate local documentary video production with Python, faster-whisper, FFmpeg, Google Drive, and Slack.

## Money Atlas Video Studio

Launch the portable application at `%USERPROFILE%\CapRocket-Custom\release\MoneyAtlasStudio\MoneyAtlasStudio.exe`, or run `money-atlas studio Video_027`. Add `--tts --captions` to start generation. The Studio reuses the Python pipeline and opens the native editable CapRocket timeline automatically. See [delivery, usage and validation](docs/STUDIO_DELIVERY.md) for the tested workflow, source inventory, and current limitations.

