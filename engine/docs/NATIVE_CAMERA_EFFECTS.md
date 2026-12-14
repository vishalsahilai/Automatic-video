# Native camera effects — 8 November 2026

## Working application

Studio: `C:/Users/sahil/CapRocket-Custom/release/MoneyAtlasStudio/MoneyAtlasStudio.exe`

Modern editor: `C:/Users/sahil/CapRocket-Custom/release/CapRocket-MoneyAtlas/CapRocket.exe`

Modern source: `C:/Users/sahil/CapRocket-Custom/modern-caprocket`

Use Studio, select Video_027, and click **Edit in CapRocket**. It opens the updated modern editor and `Video_027_CapRocket_Effects.caprocket.json` automatically. The editor window is titled **CapRocket — Money Atlas Effects**. Studio retains Generate Video, project management and final-video preview.

This is a portable build of the actual installed CapRocket 2.0.0 source, extended with native camera effects. The original installed application and its shortcuts are preserved. Its ASAR SHA256 remains B6178CB9756CB0432E72DB89D0E0DA46EE4E579485DE340069B3E9AAA45904A4. Stock 2.0.0 does not implement the new effect IDs: use the updated build for Effects projects.

## User workflow and model

Effects has searchable **Zoom In**, **Zoom Out** in Motion, and **Glow** in Particles & light. Functional pink + buttons and native panel drag/drop target the selected picture, or the picture at the playhead. Empty/gap positions do not receive effects on unrelated pictures.

Each effect is an existing native `effectClips` item: `id`, `fx`, `targetClipId`, `start`, `duration`, `params`, `disabled`. Native effect timeline selection, drag/trim, history, duplicate, delete, save and reopen are retained. Clicking + again on an already-zoomed picture replaces that camera zoom; it does not duplicate the imported zoom. Explicit duplication is supported and composes in effect-array order.

Dedicated settings include enabled, start time, duration, intensity, start/end scale, Linear / Ease In / Ease Out / Ease In Out Sine, focal X/Y, Reset, Duplicate and Remove. Defaults are 1.00–1.06 / 1.06–1.00, sine easing and centered focus. The start/end pose is held outside the animation span, avoiding a mid-image snap when the effect is shortened. Basic image scale/position and other specifications remain independent. Transform handles follow the animated picture.

Glow is a timed, target-bound frame-edge glow with intensity, radius and color. It uses the native Canvas light-effects overlay path in both preview and export. Existing text-shadow glow and native mask-border glow remain intact; the new frame-edge glow does not replace those styles.

## Shared rendering and migration

`cameraEffects.js` resolves effects once per project edit and attaches relevant effects to their target clips. Native `anim.stateAt` uses that model in preview and when producing FFmpeg motion curves. `easing.js` shares the easing functions with native keyframes, and `clipTiming.js` shares existing native timeline timing. Only visible clips evaluate camera animation during preview. The new effect thumbnails do not continuously render animations.

Older imported scale keys migrate into camera effects and are removed from the image's scale-key property, preventing double zoom. Known cosine samples become compact sine parameters. Arbitrary user-edited samples, including native spring/back easing, are preserved until the user explicitly changes curve settings. Other transform keyframes remain editable. Migration is idempotent (`cameraEffectsVersion: 1`).

The native Open/save path backs up older imported projects before writing converted data. Python creates a separate Effects project and preserves the previous Modern project byte-for-byte; a matching backup was verified under render/project-backups. Source backup: `C:\Users\sahil\CapRocket-Custom/backups/native-effects-20261108-013232`.

The Money Atlas exporter now reads the existing image/zoom timeline, emits native camera effect entries, and includes the Effects project in generation's editable outputs. Unchanged-source reopens retain native user edits. Updated source data backs up the prior Effects project. No Deepgram narration was regenerated or paid API called.

## Completed tests

- Three disposable images: Zoom In, Zoom Out and No Zoom. Actual + buttons, settings edits, effect timeline, native undo/redo, drag/drop, deletion, native save/reopen and MP4 export passed.
- Live preview transforms changed in the expected directions. Pixel-based measurements of the exported 9-second 640x360 / 30 FPS MP4 gave magnification ratios **1.157**, **0.872**, and **1.000** for the three images.
- Timeline clicks opened effect settings; enable/disable, duplicate and Undo passed. Model tests also cover duration trimming, serialization and rejection of nonexistent targets.
- Glow +, settings, save and native MP4 export passed.
- A **9-second 3840x2160 / 30 FPS** export passed with both camera zooms, new Glow and the existing Burning Glow. H.264/AAC, 270 video frames. Narration matching passed. This exercised the bounded native exporter across two render batches.
- A video clip with a nonzero source In point passed Zoom In preview and MP4 export.
- Native Open migrated a disposable older project and created a byte-identical backup. The saved result contains Effects-track items without duplicate imported scale keys.
- Video_027: **262 images, 262 captions, narration, 116 camera effects** (63 Zoom In and 53 Zoom Out), 3840x2160 / 30 FPS.
- All **23,014 Video_027 frames** match the previous native animation math to floating-point precision: maximum scale difference **2.22e-16**. The Python-generated Effects project independently passed that comparison.
- Clicking + on an already-zoomed Video_027 target kept effect count/identity; Undo restored the original parameters exactly.
- Video_027 playback measured **33.5–34.6 ms/frame (about 29–30 FPS)** across the test sessions, p95 50.2 ms in the measured session. Narration advanced with readyState 4 and no errors. Images loaded at sampled seeks near 1, 128, 384 and 765 seconds. Caption timing and narration remain unchanged.
- Python suite: **22 passed, 4 subtests passed**. Native model/migration tests passed, including sparse edited keys with all six existing native easing types.

Evidence, screenshots and videos: `C:\Users\sahil\CapRocket-Custom/test-results/native-effects`.

No full-duration 4K render was performed for this task. Completed export validation used short 360p and 4K projects; the full Video_027 project was verified through playback, save/load and all-frame motion comparisons.

## Remaining limitations

Large bounded exports support the main picture track, camera effects, native picture/light effects, captions and narration. Large projects containing overlay/sticker tracks, gaps or transitions still need a broader bounded compositor; the editor returns an explicit error for those arrangements. Small projects retain the original native exporter. Unsupported arrangements are not silently flattened or discarded.

Camera effects are targeted free-track items. Their timing remains independent; retime or reapply target effects after rearranging or splitting source clips as needed.

Imported edited samples are retained inside an effect. Changing a dedicated curve setting intentionally replaces those samples, as stated in the inspector. New scale settings are constrained to at least 1.0 to avoid introducing black edges.

## Modified files and rebuilding

Modern source: cameraEffects.js, easing.js, clipTiming.js, anim.js, store.js, effects.js, fx/apply.js, App.jsx, Preview.jsx, LeftPanel.jsx, Inspector.jsx, CameraEffectInspector.jsx, styles, local bundled-font build support, and native main.cjs / atlas-export.cjs.

Studio: modern-caprocket.cjs, modern-export-compat.cjs, studio.cjs, main.cjs, dashboard labels and portable build integration. A separate Studio profile copies the old workspace preference and preserves the already-running earlier dashboard.

Python: modern_caprocket.py, caprocket_export.py, conversion/migration tests. The previous source-project files and installed applications remain intact.

Build modern editor: `npm run build:modern` from CapRocket-Custom. Build Studio: `npm run build:portable`. Native model tests: `npm run test:camera`. Python unit tests: `venv/Scripts/python.exe -m pytest tests/unit -q` from the Money Atlas Python repository. No GitHub push was made.
