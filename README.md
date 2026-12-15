# Money Atlas Video Studio

A local Windows documentary-production studio combining a Python automation engine, an Electron/React dashboard, and customized Modern CapRocket 2.0.0. This repository consolidates the existing system; it is not a rewrite.

The intended daily workflow is **video title + complete script + optional character reference → Generate Video**. Configure the provider accounts once. The application can then plan scenes, create prompts, obtain images, narrate, synchronize, edit, render, notify Slack, and wait for review. Codex and ChatGPT are development tools only; neither is a runtime dependency or subscription requirement.

## Current delivery status

**gflow-cli 0.118.0 is the exclusive automated image provider.** The previous Node Google Flow MCP integration and its selector, browser controls and dependencies have been removed from the active source/build. Recovery copies and historical project checkpoints are preserved. An earlier gflow image succeeded, but the latest normal-browser standalone acceptance test was rejected with `PUBLIC_ERROR_UNUSUAL_ACTIVITY` / HTTP 403 after a verified zero-credit quote. Automated Flow production remains blocked; this change does not remove Google's restriction. No further live generation is authorized until normal provider recovery and explicit acceptance approval.

**Local image production is available while Flow is unavailable.** Use **Import Numbered Images** for projects with saved planning, or **Plan with AI, then Import Images** for a new project. This route skips Flow entirely and preserves its historical jobs. See [manual-image workflow](docs/MANUAL_IMAGES.md). The current build is `studio/release/MoneyAtlasStudio-Manual/MoneyAtlasStudio.exe`.

The existing AI planners, Deepgram narration, timestamp alignment, FFmpeg rendering, native camera effects, captions, Modern CapRocket export, review and Slack components are retained. An offline cached-audio end-to-end test covers rendering and editable export. Existing uncertain provider jobs remain owned by their original provider and are never transferred or blindly retried.

## Architecture

```mermaid
flowchart LR
    UI[Electron + React Studio] <-->|preload IPC| MAIN[Electron main]
    MAIN <-->|JSON lines over stdin/stdout| PY[Python Studio bridge]
    PY --> JOB[Checkpointed video workflow]
    JOB --> PLAN[Gemini / Qwen / OpenAI planners]
    JOB --> BATCH[Sequential image batch]
    BATCH --> CLI[Pinned gflow public CLI]
    BATCH -->|historical provider ownership| REVIEW[Stop for manual review; preserve checkpoints]
    CLI --> FLOW[Google Flow / isolated normal Chrome]
    JOB --> TTS[Deepgram + cached narration]
    TTS --> SYNC[Faster-Whisper and alignment]
    SYNC --> TIMELINE[Images, captions, audio and effects]
    TIMELINE --> FFMPEG[MP4 renderer]
    TIMELINE --> CAP[Editable Modern CapRocket project]
    JOB --> SLACK[Optional completion webhook]
    JOB --> REVIEW[Preview, approval and save]
    JOB <--> DISK[Local projects, caches and checkpoints]
```

### Source layout

```text
engine/
  src/money_atlas/
    automation.py          Resumable production workflow
    planning.py            Exact-script segmentation and visual prompts
    secure_settings.py     Windows DPAPI credential storage
    api_usage.py           Token budgets, costs and cached responses
    gemini*.py             Six-key state, quotas, cooldowns and recovery
    checkpoints.py         Process/thread-safe durable checkpoint writes
    flow/
      gflow_cli.py         Replaceable pinned CLI provider
      configuration.py     New-batch selection; existing-provider ownership
      batch.py             Sequential processing, validation, resume and numbering
      gflow_guard.py       Mandatory live zero-credit and account-safety gate
      versions.py          Credential-free official release check
      gflow_verified.json  Reviewed runtime compatibility profiles
    caprocket_export.py    Editable native editor projects
    pipeline.py            Narration, transcription, synchronization and render
  integrations/
    gflow-cli/             Pinned dependency lock and MIT license, not upstream code
  tests/                   Offline tests; private real media excluded
studio/
  electron/                Main process, IPC, editor launch and preview/export helpers
  src/                     Dashboard and existing editor UI
  modern-caprocket/        Modern editor and native camera-effects source
  scripts/                 Existing build and integration tests
scripts/
  install_gflow.py          Fresh isolated pinned installation
  make_test_fixtures.py     Synthetic offline images
  build_gflow_standalone.py Add adapter to a new copy of a verified standalone
  test_gflow_standalone.cjs Actual application test with generation blocked
docs/                      Provider integration and release limitations
```

`SOURCE_ORIGINS.json` and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) identify inherited code. Existing upstream license files are retained. Installed dependencies, upstream gflow checkouts, private browser state and executable builds are not published.

## Windows development setup

Use Python 3.12, Node.js compatible with the retained Vite/Electron manifests, system Google Chrome, and FFmpeg/FFprobe on PATH. A first transcription may need the configured open-source Whisper model download. API credentials are required only for the corresponding live services.

```powershell
python -m venv engine\venv
engine\venv\Scripts\python.exe -m pip install -e "engine[test]"
npm --prefix studio ci
python scripts\install_gflow.py --destination C:\LocalTools\money-atlas-gflow-0.118.0
engine\venv\Scripts\python.exe scripts\make_test_fixtures.py
```

The pinned gflow environment is separate from the engine, the legacy SDK and any existing gflow installation. The installer refuses an existing destination. It installs standard Playwright dependencies, not patchright or stealth extras. Do not run `image batch`: upstream reports it unsupported on the newer `flow.google.com` host.

For the existing native camera editor, `studio/modern-caprocket/package.json` and its MIT license are preserved. Its independent rebuild dependencies are not installed or upgraded by this integration; existing verified editor binaries are reused in the tested Windows build.

Before rebuilding the Modern editor from source, restore its exact native font dependencies with `python scripts\restore_native_fonts.py --baseline C:\Existing\MoneyAtlasStudio-Standalone`. The 582 binary font dependencies are excluded from Git; their CSS, original paths and SHA-256 manifest are included. The restorer verifies every asset and never modifies the existing application.

Start development with `npm --prefix studio start` after installing the engine environment. The dashboard locates the sibling `engine` checkout. RTK is optional for other developers; where installed, use `rtk git status`, `rtk git diff`, `rtk npm run build`, and `rtk pytest` explicitly. Terminal compression is unrelated to API token usage.

## Settings and authentication

The Settings screen contains:

- Gemini, Qwen or OpenAI provider, model, credentials, connection test and API token budgets/rates.
- Deepgram voice/model and endpoint.
- Google Flow project URL and the exclusive gflow-cli runtime/profile configuration.
- Isolated gflow Python path, data directory, profile name and an authentication-only test.
- Normal isolated Flow login, default character reference and optional Slack webhook.
- Resolution, FPS and image-fit defaults.

Save provider changes before testing authentication. The actual CLI status test checks the session; an absent profile reports login required. It does not prove quota availability or successful image generation. Complete login manually and stop on provider restrictions. Never copy cookies from the blocked production profile to evade a restriction.

Credentials use Windows DPAPI for the current user. There is no plaintext-secret fallback. The updated application has a separate user-data directory, `MoneyAtlasStudio-Automatic-video`, and copies existing encrypted settings once when first launched normally. The original application's settings remain unchanged. Gflow has a separate data/profile directory and receives no Gemini/OpenAI/Qwen/Deepgram/Slack credentials.

Relevant names, without values: `MONEY_ATLAS_USER_DATA`, `MONEY_ATLAS_SETTINGS_PATH`, `MONEY_ATLAS_WORKSPACE`, `FFMPEG_PATH`, `FFPROBE_PATH`, `GFLOW_CLI_HOME`. The adapter enforces `GFLOW_CLI_TRANSPORT=ui_automation`, `GFLOW_CLI_BROWSER_ENGINE=playwright`, visible Chrome, classic/direct UI, `flow.google.com`, one image, and a zero-credit cap. It disables experimental transports and wire reads/writes. The ordinary engine's optional `.env` settings are documented in `engine/.env.example`; live provider credentials belong in encrypted Studio Settings.

## Production flow and recovery

1. Create a project from a title and the untouched narration script. A supplied character image is validated and copied into that project; an empty reference is valid.
2. The chosen planning API returns validated scene boundaries and detailed prompts. Completed responses are cached and original script wording is preserved.
3. Money Atlas invokes one public `gflow image i2i` or `image t2i` command per scene using the exact prompt, Nano Banana 2.1, 16:9, x1, one standing Flow project and local output directory.
4. Submission intent is durably saved before CLI execution. Structured errors retain charge uncertainty, suggested next action, operation ID and rate cooldown. Provider restrictions stop the batch; there is no automatic fresh-submit loop.
5. Completed downloads are checked and published through existing FFprobe/FFmpeg validation as `L001.png`, `L002.png`, etc. Original dimensions are preserved; rendering normalizes aspect ratio.
6. Pause/cancel stop subsequent scenes after the current blocking CLI call returns safely. They do not cancel a server-side generation. Restart/resume skips completed images and consumes saved receipts without regenerating them.
7. Deepgram narration, cached transcription/alignment, captions, zoom/effects, MP4 and editable CapRocket export use the existing engine. Slack completion is optional. Final output waits for review and approval.

The CLI explicitly reports no idempotent-submit guarantee and no universal CLI image-reconcile/download-by-ID command. An interrupted request with no confirmed local result therefore requires manual reconciliation. A local timeout is not permission to submit it again. Existing unresolved scene-001 jobs are never reset merely because a provider was changed.

## Offline verification

```powershell
$env:PYTHONPATH = "$PWD\engine\src"
engine\venv\Scripts\python.exe scripts\make_test_fixtures.py
engine\venv\Scripts\python.exe -m pytest engine\tests\integration\test_gflow_cli.py engine\tests\integration\test_flow_batch.py engine\tests\integration\test_automation.py engine\tests\integration\test_provider_resume.py engine\tests\integration\test_checkpoints.py -q
```

These tests use mocked CLI JSON and local images/audio; they do not call paid APIs. Some historical acceptance tests require excluded local fixtures and skip when unavailable. Do not run external tests or live generation without authorization.

## Standalone build and verification

The current gflow-only application uses `MoneyAtlasStudio-GflowExclusive` user data. It copies existing DPAPI-encrypted settings once from the prior installation without modifying that installation. Existing projects are retained. Historical batches owned by the retired provider are blocked for review, never transferred or resubmitted automatically.

The Settings **Check Upstream Releases** button reads only the official GitHub release metadata. It does not install, upgrade, authenticate to Flow or submit images. See [gflow-only migration and update procedure](docs/GFLOW_EXCLUSIVE.md) for independent runtime updates and the successful/failed-test comparison.

The tested incremental build reuses a verified existing runtime/editor while writing a **new** output directory:

```powershell
engine\venv\Scripts\python.exe scripts\build_gflow_standalone.py --baseline C:\Existing\MoneyAtlasStudio-Standalone --gflow-venv C:\LocalTools\money-atlas-gflow-0.118.0
node scripts\test_gflow_standalone.cjs
```

The new folder is `studio/release/MoneyAtlasStudio-Standalone`. Launch `MoneyAtlasStudio.exe` from that complete folder. Gflow's runtime/dependencies are packaged separately from the existing Python engine. No old executable, installed editor, project or existing gflow environment is overwritten. This incremental build requires the verified baseline; a fresh-machine distributable builder without that baseline remains future work. The retained Studio/editor build scripts are included for that work.

## Source control and exclusions

This repository starts with a clean consolidation commit; old repositories/remotes/history remain unchanged. `.gitignore` excludes credentials, profiles, `.env` secrets, encrypted settings, generated production media/projects, caches, dependencies, executables and large build outputs. Only reviewed source, manifests, tests and documentation are committed. Gitleaks scans the staged source/new history and the old Studio history before publication. Future pushes require approved, tested changes and another secret scan; no automatic force-push or generated-asset upload is configured.
