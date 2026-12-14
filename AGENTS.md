# Development policy

- This consolidated checkout is the authoritative source: `engine/` and `studio/`. Preserve the prior production installations, repositories, projects and profiles.
- Use RTK explicitly for supported development commands when installed; do not infer API token savings from terminal compression.
- Back up before production changes. Build into a new output directory, run relevant offline tests and the standalone test, and preserve completed work and unknown submission checkpoints.
- No live Google Flow generation until the existing provider restriction is resolved and the user explicitly approves one controlled test. Validate that reference-conditioned image and numbered download before enabling a larger batch. No restriction evasion, patched browser engine, proxy rotation or undocumented transport.
- Gflow is pinned to 0.118.0 in an isolated runtime. Use only supported public CLI commands; do not assume `image batch` works on `flow.google.com`. Do not switch an existing batch to another provider.
- Gflow is the sole active image provider. Do not restore the retired Node MCP provider or reset historical batches. Future runtime versions require an explicit reviewed registry profile, pinned lock, offline compatibility/safety tests and separately approved live acceptance; release checking must never install or enable an update.
- Image commands run through the local `gflow_guard.py` launcher with unchanged public CLI arguments. Its narrowly pinned private composer hook reads the live zero-credit quote before submission because upstream's credit cap only covers video. Keep the hook fail-closed, version-checked and offline-tested; never remove it or silently fall back to unguarded image submission.
- No billable AI/narration calls without approval. Never regenerate completed responses or images unnecessarily.
- The application must operate without Codex, ChatGPT or an MCP coding agent at runtime.
- After future user-approved implementation work, commit and push tested source changes to this repository's `origin` (`vishalsahilai/Automatic-video`). Scan staged files and all published history for secrets first. Never push generated media, credentials, profiles, settings, dependencies or executable builds. Never force-push, delete remote branches, or change the old repositories' remotes.
- Respect the retained third-party licenses and provenance notices. The upstream gflow checkout and installed dependencies do not belong in Git.
