# Architecture

The package keeps deterministic domain logic separate from external adapters:

- `script_io`, `normalization`, `alignment`, and `timing`: pure parsing/alignment/timeline logic.
- `media`, `rendering`, `captions`, and `validation`: safe subprocess-array FFmpeg integration.
- `transcription`: lazy faster-whisper/CTranslate2 adapter and fingerprinted JSON cache.
- `drive`: lazy Google Drive API v3 OAuth, pagination, resumable upload, atomic downloads, and bounded exponential retries.
- `pipeline`, `state`, and `cli`: orchestration, resumability, status, and commands.
- `ports`: structural protocols for transcriber, storage, and renderer substitutions.

The canonical audio master is lossless PCM derived once from the downloaded source. That exact file is decoded by faster-whisper and encoded into the final AAC stream, avoiding independently decoded source paths. It is rebuilt only if the source audio or canonicalization inputs change.

Alignment expands approved and observed text into comparable spoken tokens, then globally aligns both sequences. Expanded tokens retain their script line and observed word-timing association, supporting normalized 1:k and k:1 equivalence. Global DP gaps/substitutions support omissions and additions without losing monotonicity.

Timeline construction uses one shared boundary vector. Pauses are split at adjacent timestamp midpoints; overlapping word estimates choose the next start. Boundary frames are quantized in sequence and the final boundary is fixed to the canonical total. This makes the timeline gap-free and overlap-free by construction.

Each still is a single FFmpeg input frame. `zoompan` generates the exact required frame count once. Segments are individually probed, grouped into resumable concat-demuxer chunks, then concatenated and muxed. No enormous filtergraph is generated.

State is advisory; fingerprints are authoritative. Transcription keys include audio bytes and Whisper settings. Segment keys include image bytes, timeline entry, rendering quality, fit mode, and motion settings. Changing CRF rerenders but does not retranscribe. Changing the model retranscribes.

