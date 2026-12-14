# Third-party provenance

Money Atlas Studio reuses existing software. This repository does not relicense upstream work or include downloaded runtimes and dependencies.

| Component | Source and provenance | License and distribution |
|---|---|---|
| Original Studio/editor shell | [medhachim/CapRocket](https://github.com/medhachim/CapRocket), local base `1cab5263768180526b751ce44eb39308ccd10ffe` | Upstream package declares MIT. Existing source and package metadata retained; Money Atlas dashboard/integration changes are included. |
| Modern CapRocket | `studio/modern-caprocket` | MIT; its original LICENSE is retained in that directory. |
| Legacy customized Flow SDK | [ParkSangGwon/google-flow-mcp](https://github.com/ParkSangGwon/google-flow-mcp), base `9d651b702b59625982e2f0b4c06230ed553ac18a` | MIT; original LICENSE retained under `engine/integrations/google-flow-mcp`. Source is deliberately retained for Money Atlas's substantial direct-mode, job-tracking and failure-detection customizations. Dependencies, browser state and builds are excluded. |
| New optional gflow CLI provider | [ffroliva/gflow-cli](https://github.com/ffroliva/gflow-cli), release 0.118.0, commit `dc6fc86474bfb27c4579ae40cbd821dc131acf66` | MIT. Installed as a pinned dependency; its upstream checkout and dependencies are not copied into this repository. |
| FFmpeg, Electron, React, Whisper, fonts and other dependencies | See retained package manifests, lockfiles and asset notices | Their respective licenses apply. Download/install them through the documented build process; compiled dependencies are excluded from Git. FFmpeg distribution license depends on the selected build. |

`SOURCE_ORIGINS.json` records the consolidation sources. No original Git history is imported. Personal character references, generated media, projects, credentials, profiles and installed application binaries are deliberately excluded.

The editor's 582 native WOFF/WOFF2 font dependencies are also excluded from Git. Its original font CSS and a SHA-256 manifest are retained. `scripts/restore_native_fonts.py` restores the exact original assets from the verified existing distribution without changing the baseline. These open-source Fontsource/SIL OFL assets retain their existing embedded copyright/license metadata; obtain their licenses with the corresponding Fontsource packages/distribution. No font binary is newly redistributed by this repository.
