# Local Google Flow image batches

The Studio dashboard now has a **Google Flow Images** panel inside each selected project. This extends the existing Python engine; Deepgram, synchronization, the renderer and Modern CapRocket remain separate and unchanged.

1. Create/select a video project. If creating a project before images exist, cancel the optional input-import dialog. Keep the required narration script and approved caption lines in the normal `input` folder before generating the video.
2. Paste numbered prompts (`001: scene description`, one per line) or import JSON/TXT. JSON accepts `[{"scene_id":"001","prompt":"…"}]` or `{"scenes":[…]}`. This phase does not generate prompts from raw scripts.
3. Choose reusable character references and the Google Flow project URL. The existing Alex reference is the configured default. Save Image Batch snapshots the references into the video project.
4. Check Flow Readiness (no generation submission), then Generate Images. Normal Google authentication and provider confirmations must be handled by the user. Rights/credit/authentication errors stop processing; nothing bypasses them.
5. Pause after Current Image or Cancel Remaining Images lets the active request finish safely and prevents the next submission. Resume Images also works after restarting Studio. Completed files are hash-checked and skipped. Cancellation does not delete output.
6. When images finish, use the existing Generate Video / Edit in CapRocket workflow.

## Storage and recovery

- `flow/batch.json`: ordered prompts, status, reference hashes, output hashes and provenance.
- `flow/references/`: immutable per-batch reference snapshots, reused for each request.
- `flow/downloads/<number>/<fingerprint>/`: original provider downloads inside the selected video project.
- `flow/receipts/`: completed provider responses, written before publishing the image.
- `flow/mcp-state/jobs/`: stock MCP jobs for recovering a submitted request.
- `input/images/` (or the existing numbered images folder): genuine PNGs named using the engine's `IMAGE_PATTERN`, usually `L001.png`; a numeric pattern produces `001.png`. Original dimensions are preserved. PNG encoding never applies a crop or scale.

The renderer already normalizes the video canvas using `IMAGE_MODE=cover`, `contain`, or `blur_pad`. Native 1376×768 output can therefore be used on a 16:9 timeline without destructively changing the source.

The controller writes an in-flight checkpoint before a submission and never automatically repeats an uncertain request. Resume reconciles a saved receipt or a uniquely matching MCP job. If neither exists, it blocks for manual review. Missing or changed completed files also stop the batch instead of silently regenerating them. Restore those files from backup. Changing prompts/references on an existing batch is rejected; use a new project so earlier results stay intact.

OS-owned per-project locks prevent simultaneous workers. A shared provider lock prevents multiple production batches from driving the browser at once. Locks release when the process exits; do not delete locks to work around an active worker. Avoid running the preserved isolated test harness against the same Chrome profile while a production batch runs.

## Replaceable provider and runtime

`src/money_atlas/flow/provider.py` defines the provider boundary: `prepare`, `generate`, `recover`, `close`. `factory.py` selects `google-flow-mcp` or an explicit offline `replay` provider. Replace this boundary when adding another supported automation implementation; the batch controller and UI do not depend on browser selectors.

Local `flow-provider.json` records Node, server path, browser configuration, default references and the default Flow project URL. It contains machine-specific paths and is gitignored. The production server is a preserved copy under `integrations/google-flow-mcp`, with its MIT license, compiled JS and tested dependencies. It is pinned to upstream commit `9d651b702b59625982e2f0b4c06230ed553ac18a` plus the tested layout/readiness and zero-credit safety modifications. No dependency upgrade was performed. `source` and `dist` are both retained.

The browser configuration currently points to the already authenticated isolated Park Chrome profile and loopback CDP port 9447. This is independent of both gflow-cli profiles. Keep that profile directory available, or deliberately configure another normal Chrome profile and sign in manually. Never commit browser profiles, cookies or state. Project MCP state is separate for each video.

Runtime needs Python, Node and normal Chrome, plus existing FFmpeg/FFprobe for validation and PNG encoding. Python calls a local Node MCP subprocess through JSON-RPC stdio. There is no hosted MCP service, assistant subscription or OpenAI/Qwen API in this path. Google account availability, model quotas and provider terms still apply. The inherited zero-credit confirmation guard rejects nonzero/ambiguous approval cards; model availability and pricing may change.

## Standalone Python

From the engine directory in PowerShell:

```powershell
$env:PYTHONPATH = Join-Path $PWD 'src'
.\venv\Scripts\python.exe -m money_atlas.flow.cli configure --project workspace/Video_028 --prompts prompts.json --reference assets/flow-references/alex-original.png --flow-project-url https://flow.google.com/project/YOUR-PROJECT-ID
.\venv\Scripts\python.exe -m money_atlas.flow.cli prepare --project workspace/Video_028
.\venv\Scripts\python.exe -m money_atlas.flow.cli run --project workspace/Video_028
.\venv\Scripts\python.exe -m money_atlas.flow.cli status --project workspace/Video_028
# From another terminal while a batch runs:
.\venv\Scripts\python.exe -m money_atlas.flow.cli pause --project workspace/Video_028
# Resume uses the same run command; cancel also preserves completed images.
```

Use `--config` to choose another local provider configuration and `--pattern` at configuration time if the engine uses a different image naming pattern. Match `IMAGE_PATTERN`; do not change the pattern mid-batch.

## Offline validation

`tests/integration/test_flow_batch.py` reuses the three previously generated Alex images. It tests preparation, numbered outputs, pause/cancel, restart recovery, output/reference integrity, duplicates and the production JSON-RPC adapter against an offline Node MCP fixture. `scripts/test-flow-studio.cjs` in the dashboard tests the actual Electron/preload/React/Python path with a replay-only workspace. `scripts/validate_flow_render.py` verifies a short MP4 with captions/audio and a native Modern CapRocket project. No additional Google or Deepgram requests are needed for these checks.
