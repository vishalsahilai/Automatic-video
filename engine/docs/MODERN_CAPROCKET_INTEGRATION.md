# Installed CapRocket integration repair — 7 November 2026

## Application identification

The separately installed modern application is `C:/Users/sahil/AppData/Local/Programs/CapRocket/CapRocket.exe`, product CapRocket, version 2.0.0. Windows uninstall records and both CapRocket shortcuts identify this executable. Its installed resources were inspected read-only. No installed executable or ASAR was modified.

`C:/Users/sahil/CapRocket-Custom` contains the earlier custom editor and the Money Atlas dashboard source. `release/MoneyAtlasStudio/MoneyAtlasStudio.exe` is the dashboard's portable Electron runtime. Previously Edit in CapRocket switched React views inside that runtime into the older editor; it did not launch the installed modern application. The HTML title also remained Free Video Editor.

## Implemented flow

The existing desktop Money Atlas shortcut still launches the rebuilt dashboard. Select Video_027 and click Edit in CapRocket. Python converts cached editable data into `workspace/Video_027/render/Video_027_CapRocket_Modern.caprocket.json`, then Studio launches the installed CapRocket executable and invokes its real native Open handler. Studio remains the project/generation dashboard. Export MP4 opens the same installed app/project and starts its native export dialog.

CapRocket 2.0.0 has no project command-line argument, open-file event, or project file association in its shipped main process. Merely passing --project cannot load anything. The version-checked local adapter uses Electron's loopback inspector interfaces and the app's shipped testing API to invoke native Open. It supplies the chosen filename through a one-shot native dialog adapter. Native Open registers the file for access, loads it, and updates the application's save target. This avoids the autosave corruption risk of directly replacing React state. This is a Studio integration bridge, not a claim that stock CapRocket supports --project.

The installed application uses a separate Studio-managed profile under `%APPDATA%/MoneyAtlasStudio-Modern/installed-caprocket/profile`. Ordinary CapRocket windows and settings remain separate. The adapter reuses its managed instance, backs up the previous project's raw recovery data, and preserves edits when the same generated source is selected again. Opening never calls the generation pipeline or Deepgram. A new Studio user-data directory also preserves the old dashboard's existing state and allows the updated build to coexist with a running older window.

The export adapter also wraps the native export handler for large Money Atlas projects. A single graph for all 262 stills exhausted resources on this 8 GB machine, so supported Money Atlas timelines are exported in bounded groups using the installed application's native runExport implementation and already-rendered native caption frames. Native H.264 parts are concatenated without re-encoding and one native audio mix is muxed once, avoiding audio drift at batch boundaries. Caption/image glow and keyframes remain native. Large timelines with overlays, stickers, free effects, gaps, or transitions currently produce an explicit integration limitation; they are never silently flattened or discarded. Supporting those arbitrary edited timelines requires a full bounded renderer in the modern v2 source. The stock exporter produced a 43,966-character process command for Video_027, exceeding the Windows process limit (native test returned spawn ENAMETOOLONG). An export-only clone uses short temporary hard links to the original media, with copy fallback across volumes; the native project keeps its original paths. Temporary aliases are removed after export. Native encoding, text rendering, masks, motion, and progress remain in the installed application. The integration changes scheduling and final joining.

The inspectors bind ephemeral loopback ports. The adapter verifies executable path, profile, installed version, and installed renderer URL before interacting. Other installed versions produce an explicit error instead of guessing their schema. Future first-class integration should add project argv/open-file handling and IPC to the installed v2 source, retaining the same native Open/save registration logic.

## Native format and effects

The root media/videoClips/audioClips/textClips model is related to the legacy model, but legacy zoom/glow fields are ignored by modern v2. Conversion writes native source-time transform keyframes, font IDs, stroke/shadow, text animations, and optional image mask glow. Images and narration remain the original files. Resolution, FPS, clip lengths, and editable text timing remain in native fields.

Native v2 fits images using contain. The conversion includes a static contain-to-cover scale factor to preserve the original framing. Native easing has no cosine preset. Cosine curves are preserved at each project frame using editable linear keyframes; key values and easing remain editable. Original zoom parameters are retained in moneyAtlasMotion metadata. To change the whole original two-endpoint cosine as a single preset, v2 needs a cosine easing/preset implementation; changing a static scale alone does not replace existing animated keys.

Caption glow maps to editable native shadow with zero offset. Image glow maps to native editable rectangle-mask border glow. The latter follows the image/mask and cannot exactly reproduce the legacy canvas-fixed edge glow. Exact fixed-edge glow requires a dedicated full-frame glow overlay or porting the legacy implementation from `C:/Users/sahil/CapRocket-Custom/src/components/Preview.jsx` and its export helpers into modern v2 preview/export source. The legacy zoom/glow controls live in `src/components/Inspector.jsx`, with zoom/glow semantics in `src/store.js`; the inspected modern 2.0.0 source snapshot is under `test-results/modern-inspection/source`. Conversion records and surfaces this limitation; it does not silently omit enabled glow.

The converted output is separate from every original .fve.json. A source-hash match reuses the native project, retaining native user edits. A changed source backs up the prior native file before conversion.

## Verification

- Rebuilt portable dashboard; clicked its actual Edit in CapRocket button with Video_027 selected. Dashboard status confirmed installed CapRocket 2.0.0 and native project name.
- Installed renderer showed the modern dark/pink interface, all 262 image clips, 262 editable captions, and one canonical narration clip. Media count 263. Settings 3840x2160, 30 FPS. Screenshot: `C:/Users/sahil/CapRocket-Custom/test-results/modern-native/video027-modern.png`.
- Narration playback advanced from 1.0 to 3.125 seconds, unpaused, volume 1, readyState 4, no media error. The original canonical WAV was reused.
- Actual caption textarea displayed the original first caption; native caption editing/save was additionally tested on the disposable project.
- Against the installed app's animation source, 10,464 animated frame scales matched exactly (maximum error 0), including 63 zoom-in and 53 zoom-out clips. Remaining clips are static/disabled zoom.
- Disposable project created from one cached image, one caption, and a three-second portion of cached audio. Opened with native Open and saved through native Save As. Native H.264/AAC MP4 export succeeded: 640x360, 30 FPS, 3 seconds. Audio mean -20.9 dB, peak -6.0 dB.
- A second disposable native save/export verified caption editing plus pink text shadow and image-mask glow. Screenshot and exported MP4 under `C:/Users/sahil/CapRocket-Custom/test-results/modern-native/`.
- Python unit suite: 21 passed, 4 subtests passed, including native motion/effect conversion and native user-edit retention.
- Complete Video_027 native batch export PASSED at 640x360 / 30 FPS: 23,014 video frames, approximately 767.15 seconds, H.264/AAC, 49,636,287 bytes. Narration correlations at 10%, 50%, and 90% were 0.99970, 0.99964, and 0.99978, all with zero measured lag. Frames near the beginning, middle, and end were visually inspected.
- Native 4K batch-path export PASSED for the first 8.9 seconds (three images/captions, two render batches): 3840x2160, 30 FPS, 267 frames, H.264/AAC. Narration correlations exceeded 0.99978, with zero measured lag. The complete 4K export was not completed: its original unbounded test was abandoned after the resource failure. The full-duration verification used a separate 360p copy; the editable master remains 3840x2160.
- Final packaged Studio was restarted and its actual Edit in CapRocket button tested again. Installed CapRocket 2.0.0 opened Video_027 with all 262 images, 262 captions and narration; the bounded export adapter was confirmed active. The installed ASAR SHA256 remains B6178CB9756CB0432E72DB89D0E0DA46EE4E579485DE340069B3E9AAA45904A4.
- Optional removal of the orphaned temporary folder `%TEMP%/caprocket-text-qD25Ge` was blocked by automatic approval review (policy); it was left in place. This does not affect launch or project editing/export.

## Source changes

Python: `src/money_atlas/modern_caprocket.py`, `caprocket_export.py`, `studio_bridge.py`, `tests/unit/test_modern_caprocket.py`.

Studio: `electron/modern-caprocket.cjs`, `cdp-client.cjs`, `modern-export-compat.cjs`, `studio.cjs`, `preload.cjs`, `main.cjs`, `src/components/Studio.jsx`, `src/App.jsx`, `index.html`, portable build script and ws dependency. The portable builder avoids rewriting identical runtime binaries, preserving any already-running older application. Backup before modification: `C:/Users/sahil/CapRocket-Custom/backups/modern-integration-20261107-190549`.

## Delivered verification videos

- Full timeline: `C:/Users/sahil/Downloads/money-atlas-editor-main/money-atlas-editor-main/workspace/Video_027/render/Video_027_CapRocket_Modern_Verified_360p.mp4`
- 4K segment: `C:/Users/sahil/Downloads/money-atlas-editor-main/money-atlas-editor-main/workspace/Video_027/render/Video_027_CapRocket_Modern_Verified_4K_Segment.mp4`

Open the existing desktop Money Atlas Video Studio (Custom) shortcut, or `C:/Users/sahil/CapRocket-Custom/release/MoneyAtlasStudio/MoneyAtlasStudio.exe`. Use the window titled Money Atlas Video Studio. An already-running older Free Video Editor window was preserved and should not be mistaken for the updated dashboard. No narration was regenerated and no Deepgram call was made during this repair.
