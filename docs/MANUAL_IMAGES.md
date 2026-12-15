# Manual image fallback

Google Flow authentication and automation are not required for local image import. The automatic provider remains gflow-cli; manual mode adopts local assets without switching a historical provider configuration or resubmitting any remote job.

## Existing projects with completed planning

1. Select the title-and-script project in Studio.
2. Click **Export Saved Image Prompts** and choose a new text file. No AI request is made and existing files cannot be overwritten by this export.
3. Generate/download images manually using normal permitted provider use, or supply your own assets. Use the project's saved character reference if applicable.
4. Name files by their saved scene IDs: `L001.png`, `001.jpg`, `002.webp`, etc. Importing never guesses an alphabetical order. PNG, JPG/JPEG and still WEBP are supported.
5. Click **Import Numbered Images**. Partial batches are allowed; the panel shows imported and missing numbers. Unknown/duplicate scene IDs, corrupt images and conflicting existing images are rejected before publication.
6. Once all scenes are present, click **Resume Video**. Completed planning is loaded directly without calling an AI provider. Manual mode never invokes Flow, including authentication or generation.
7. Existing narration is reused. If narration has never been created, normal production can use the configured Deepgram API; this may be billable. Preview, editable captions/effects, CapRocket export, approval and saving use the existing pipeline.

The current 65-scene project needs 65 correctly numbered images. Its original script, prompts, reference, API responses and historical scene-001 job are not reset by manual import. No assets have been imported into that production project automatically.

## New projects

Use **Plan with AI, then Import Images** after entering the title, script and optional reference. This explicitly uses your configured AI API for unfinished planning, then pauses at `awaiting_images`. It does not need Google Flow authentication or enable automated image generation. Import the numbered files and resume when ready.

## Integrity and recovery

- Original dimensions and decoded pixels/transparency are preserved while assets are published as numbered PNGs. Rendering applies the selected cover/contain/blurred-background policy. The importer reuses the existing FFmpeg/FFprobe runtime; no image-processing dependency was installed.
- Import validation covers the complete selected batch before any asset is published. Existing images with different pixels are not overwritten. A completed video's assets cannot be replaced through the importer; edit it in CapRocket.
- `automation/manual-mode-original-job.json` preserves the original workflow checkpoint. `automation/manual-images.json` records exact scene/prompt/script/reference identity, hashes, dimensions and local provenance. Original `flow/batch.json`, provider configuration and remote job receipts remain untouched.
- Images are staged in `automation/manual-imports/` with a durable receipt before exclusive publication. Interrupted local imports can recover without contacting a provider. A staged receipt is recognized even if interruption preceded the workflow-mode flag.
- Worker locks prevent import during an active production or Flow operation. Completed files are checked on resume; changed data is retained and reported for review rather than regenerated. Duplicate imports skip unchanged assets.
- Automatic Flow stays disabled while the provider restriction is unresolved. Selecting manual mode is a local production choice, not a bypass of that restriction.

## Verification scope

Offline tests cover partial/complete imports, PNG/JPG/WEBP/transparency, invalid/duplicate mappings, overwrite prevention, both crash windows, historical-job preservation and cached-plan/narration reuse. The actual standalone test imports three images through the UI and produces an MP4 and editable CapRocket project from cached narration, plays the preview, approves and saves the MP4, and skips a completed video on resume. No image generation, AI planning request or narration regeneration is needed for those tests. Slack's completion behavior is tested with a local notifier; no test webhook is sent.
