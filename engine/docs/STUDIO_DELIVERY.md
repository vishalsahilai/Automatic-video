# Money Atlas Video Studio — delivery report

Date: 7 November 2026. This report describes the local Windows build, not a published release.

## Launch and daily use

Application: `C:\Users\sahil\CapRocket-Custom\release\MoneyAtlasStudio\MoneyAtlasStudio.exe`.

Tested desktop shortcut: `C:\Users\sahil\Desktop\Money Atlas Video Studio (Custom).lnk`.

1. Open the application. Select **Video_027**, or use **New Project** to copy a folder containing your script, lines, images, and optional narration into a new project.
2. Use **Generate Video** or **Resume Processing** for processing. Leave **Force regeneration** unchecked to reuse unchanged results. The final video appears with standard playback, audio, seeking, volume, and fullscreen controls.
3. Choose **Edit in CapRocket**. The integrated CapRocket editing view opens in the same application, with original images, editable captions, and a separate narration track. No media import is necessary.
4. Select an image and edit its zoom preset, start/end scale, duration, easing, focal point, framing, or glow in **Properties**. Select a caption to change its text, font, size, color, outline, position, emphasis, fades, or glow. Select the audio track to adjust its position, volume, or mute it. Use **Import** and **Replace media** for replacement images or narration; **Split** works on the selected track.
5. Use **Save** to save your editable project, then **Export MP4**. To choose the encoder preset and CRF, deselect the clip and use the project properties. `ultrafast` is faster and produces larger files; `veryfast` is the default.

The main project workspace is:

`C:\Users\sahil\Downloads\money-atlas-editor-main\money-atlas-editor-main\workspace`

The primary editable project is:

`workspace\Video_027\render\Video_027_CapRocket_Editable.fve.json`

The original finished video remains `Video_027_final.mp4`. The separate native-editor export test is `Video_027_Studio_Export_Test.mp4`. An earlier diagnostic export is retained as `Video_027_Studio_Export_BeforeClockFix.mp4`; use the corrected `Studio_Export_Test` file.

**Open Output Folder** opens the render directory. **View Logs** reads persistent, redacted project logs from `logs\studio.jsonl`. Regenerated editable projects are backed up under `render\project-backups`.

## Command line

These commands are optional; daily use does not require a terminal:

```powershell
money-atlas studio Video_027
money-atlas studio Video_028 --tts --captions
money-atlas studio Video_028 --generate
money-atlas run Video_027 --tts --captions
```

The first command opens the Studio without processing. The second starts generation. The existing CLI remains available. A native project can also be opened with:

```powershell
MoneyAtlasStudio.exe --project "C:\path\project.fve.json"
```

An already-running Studio receives the requested project. The previously installed CapRocket executable is not replaced or associated with files.

## Architecture and preservation

The active Python source is the Downloads copy. It contains the local 262-image `Video_027`, cached narration/transcription, motion manifests, and finished media. The two Desktop copies were inspected and left unchanged. The shared renderer source hashes matched; the Downloads copy also contained the current CapRocket exporter and the relevant project assets. The Python copy is an extracted directory without Git metadata. CapRocket had existing local changes, which were preserved and extended.

Electron/React supplies the dashboard and editing view. It launches a local Python JSON-lines worker rather than a web server. The worker calls the existing pipeline, reports real stage completion and errors, suppresses Drive uploads and Slack messages, and compares decoded final audio with the canonical narration. The shared `timeline.json` frame boundaries remain authoritative.

Native image zoom comes from the actual segment manifests. Missing metadata requires explicit current settings; mismatched frame counts fail. The same cosine easing and perspective transform are used by preview and export. Caption conversion respects the ASS design canvas, including scaling its typography for the project's configured 4K resolution.

Preview images and thumbnails use a lazy, persistent 960 × 540 maximum JPEG cache. Exports use original media. The timeline only mounts visible clips. Export decodes/scales each still once, renders one clip at a time, and mixes narration against a continuous sample clock. Long filter graphs use files rather than Windows command-line arguments.

The final Python render cache hashes the timeline, source images, canonical audio, rendering settings, overlay input, renderer/caption source versions, and output file. Unchanged validated pipeline outputs can be reused without another encode. Explicit force still regenerates.

Local files are retained after upload even if an old configuration enables automatic deletion. Explicit cleanup remains available. No `.env`, OAuth credential, original image, narration, script, or original finished video was deleted. No GitHub changes were pushed.

Backups taken before changes:

- Python: `backups\studio-20261107-155047\money_atlas`
- CapRocket: `C:\Users\sahil\CapRocket-Custom\backups\studio-20261107-155047`

## Validation

Run Python commands in the active Python repository using `venv\Scripts\python.exe`. Run npm/Node commands in `C:\Users\sahil\CapRocket-Custom`.

| Check | Evidence |
| --- | --- |
| Python regression, retention, cache invalidation | `python -m pytest -q`: 23 tests and four subtests pass. The new cache test changes a real image and verifies invalidation. |
| Existing project conversion | `python scripts\validate_studio.py`: 262 images and 262 captions; every media path exists, all image boundaries match the frame timeline, all imported zoom endpoints match manifests. |
| Existing finished narration | Samples at 0, 300, and 700 seconds correlate 0.99996, 0.99994, and 0.99840 with canonical narration. |
| Cached worker generation | `python scripts\test_studio_generation.py`: four real images, cached real speech and word timings, alignment, rendering, synchronization, editable conversion, and audio comparison pass without API requests. |
| Fresh generation | `python scripts\test_live_studio.py`: one fresh Deepgram chunk, 10.32 seconds, actual offline cached Faster-Whisper `small.en`, 24 words, 100% alignment coverage, four images, final render, verification, and editable conversion pass. Credentials stay in the original configuration and child environment. |
| Edited still export | `npm run test:studio`: four images, zoom in/out, image/text glow, editable captions, save/reopen, 640 × 360 H.264/AAC, 30 FPS, 356 frames. Whole decoded narration correlation: 0.99965. |
| Existing video editing/export | `npm run test:export`: video clips with/without embedded audio, an additional audio track, and special-character captions export successfully. |
| Full-length audio clock | `node scripts\test-clock.cjs`: all 262 clips, 23,014 frames, 767.12 seconds. Three narration samples correlate above 0.9996 with zero measured sample lag. |
| Portable UI | Packaged executable discovers projects, previews final MP4, loads all 262 images/captions, plays narration, and saves/reopens edited zoom/glow through a second application instance. No renderer errors or preview timeouts were observed. |
| New project / CLI / resource cleanup | Asset-folder copying created a new project with four images and its scripts. A second-instance Studio request selected the requested project. Reopening a different audio clip stopped the previous audio element. Automatic startup generation also displayed its completed MP4. |
| Desktop shortcut and actual MP4 playback | The desktop shortcut launched the packaged application; its final player decoded 3840 × 2160 video, advanced playback, and remained unmuted at volume 100%. |
| Preview amplification | Web Audio gain supports the same 0–200% controls as export. The packaged test measured a running 2× gain graph with nonzero output waveform; pausing suspends it and switching projects disconnects the old source. |
| Full 4K native export | The corrected repeat completed in 1,258.36 seconds (20m 58s): 3840 × 2160, H.264/AAC, 30 FPS, 23,014 frames, 767.12 seconds. Runtime narration validation passed. Independent comparisons of seven representative image/zoom frames against the source segments passed, with mean pixel errors below 1 on a 0–255 scale. |

The first export test also exposed AAC priming in intermediate clips. Intermediate audio is now lossless PCM. The long-file test then exposed millisecond-rounded segment timestamps; rebuilding the mix clock from sample count eliminated that drift. A grid sizing defect that moved the preview and controls offscreen was repaired.

Useful machine-readable evidence:

- Python `test-results\existing-project.json`
- Python `test-results\generation-env\worker.jsonl`
- Python `test-results\live-generation-env\worker.jsonl`
- Python `test-results\full-export-validation.json`
- CapRocket `test-results\stills\results.json`
- CapRocket `test-results\full-clock-320.mp4.validation.json`
- CapRocket `test-results\large-export.json`
- CapRocket `test-results\portable-visible\result.json` and screenshots
- CapRocket `test-results\portable-create\result.json`
- CapRocket `test-results\portable-auto\result.json`
- CapRocket `test-results\shortcut-final\result.json`, `dashboard.png`, and `reopened.png`
- CapRocket `test-results\final-release\result.json` and screenshots (latest packaged playback, gain, project-switch and save/reopen checks)
- Native editor exports have an adjacent `.validation.json` with dimensions, frame count, decoding, and applicable narration comparison results. Python generation writes `render\audio_validation.json`.

## Acceptance status

| Criterion | Status | Evidence / scope |
| --- | --- | --- |
| Studio launches on Windows | Completed | Built portable executable, tested directly. |
| Existing projects discoverable | Completed | `Video_027` and other local workspace folders listed. |
| Processing starts from UI | Completed | Packaged Generate button exercised on a four-image project. Fresh Deepgram/Whisper generation also passed through the same worker. |
| Cached results reused | Completed | TTS/transcription reuse and final-cache reuse/invalidation tested. |
| Final MP4 displayed | Completed | Native HTML video player loaded the finished project. |
| Audio/image synchronization | Completed | Frame boundaries, source motion, full-length decoded narration comparison and seven representative 4K frames pass `validate_large_export.py`. |
| One-click editing | Completed | Integrated CapRocket view and second-instance `--project` opening tested. |
| Correct original images | Completed | 262 references verified; exports read original files. |
| Separate narration track | Completed | Canonical narration is a separate editable audio clip starting at zero. |
| Editable captions | Completed | 262 text clips; wording/style/timing remain project data. |
| Editable zoom preserved | Completed | Manifest endpoints, live animation, saved/reopened edits, and rendered zoom tested. |
| Adjustable glow preserved | Completed | Text/image controls, saved data, reopened project, and small export tested. |
| Live effects preview | Completed | Still rendering and zoom/glow inspected in the packaged editor. |
| FFmpeg renders the same supported effects | Completed | Both render native zoom and glow. Text rasterization and glow softness are approximate, not pixel-identical. See limitations. |
| Save/reopen properties | Completed | File round trip and second-instance opening retain media, timing, zoom, and glow. |
| Large-project responsiveness | Completed | 262 images/captions load, seek and play without persistent black preview, crashes, or hangs in tested navigation. Only 15 timeline clips were mounted. The final packaged test measured worst sampled seeks of 384 ms and cached seeks of 377 ms, with zero preview timeouts. Earlier simultaneous-export testing reached about 0.63 seconds. Windows reported approximately 7.3 GiB usable RAM. These observations apply to the tested project and machine. |
| Playable exported MP4 | Completed | Small and full-length native exports; exact final 4K results in validation JSON. |
| Windows application build | Completed | Tested unsigned portable build, not an installer. |

## Remaining limits

- This portable build bundles the editor, Electron, FFmpeg, and FFprobe. Generation uses this laptop's existing Python repository/virtual environment. It is not a self-contained Python installer for another computer.
- The native project imports source timing and caption styling, but does not recreate ASS entrance blur/scale transforms or the optional subscribe/CTA overlay. Existing Money Atlas rendering retains those original features. Native caption fades are supported.
- Glow uses CSS shadows in preview and layered FFmpeg strokes/borders in export. Color, strength, radius, opacity and enabled state persist, but softness can differ. Windows font rendering can also differ slightly.
- Export duration follows the main image/video track. After manually retiming clips or moving narration, keep that track long enough to cover the intended audio and captions.
- Original media paths are absolute. Moving the asset directories requires replacement/relinking; moving only the JSON does not break media that remains at its original location.
- Fresh narration was tested with one short project and the existing configured voice. Other voices, providers, 4K machines, and large multi-audio mixes have not been exhaustively tested.

## Source files changed or created

Paths in this first list are relative to the active Money Atlas repository:

```text
.gitignore
README.md
src/money_atlas/cli.py
src/money_atlas/caprocket_export.py
src/money_atlas/pipeline.py
src/money_atlas/rendering.py
src/money_atlas/studio_bridge.py
src/money_atlas/audio_validation.py
scripts/validate_studio.py
scripts/validate_large_export.py
scripts/diagnose_audio_offset.py
scripts/test_studio_generation.py
scripts/test_live_studio.py
tests/unit/test_studio_retention.py
tests/integration/test_final_cache.py
docs/STUDIO_DELIVERY.md
```

Paths in this second list are relative to `C:\Users\sahil\CapRocket-Custom`:

```text
.gitignore
package.json
electron/main.cjs
electron/preload.cjs
electron/ffmpeg.cjs
electron/studio.cjs
electron/preview-cache.cjs
electron/audio-validation.cjs
electron/studio-smoke.cjs
src/App.jsx
src/store.js
src/styles.css
src/components/Studio.jsx
src/components/Inspector.jsx
src/components/Preview.jsx
src/components/MediaLibrary.jsx
src/components/Timeline.jsx
src/components/ExportDialog.jsx
scripts/build-portable.cjs
scripts/test-studio.cjs
scripts/test-large-export.cjs
scripts/test-clock.cjs
dist/index.html
dist/assets/ (regenerated Vite assets)
release/MoneyAtlasStudio/ (runtime, application and tools)
```

The existing `package-lock.json` changes predated this work. No npm dependency upgrades were performed. Test media, reports, editable backups and Python bytecode are generated outputs, not additional application source. `release\MoneyAtlasStudio\BUILD-MANIFEST.json` enumerates every packaged file, its byte length and SHA-256. The portable folder contains dependency license files. Keep its entire directory together when moving the executable.

To rebuild the local portable application:

```powershell
npm run build:portable
```
