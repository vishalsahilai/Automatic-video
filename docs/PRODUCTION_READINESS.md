# Production checkpoint and image quote fixes — 2026-12-15

This report describes the earlier checkpoint/quote release. See [the current exclusive-gflow integration](GFLOW_EXCLUSIVE.md) for the subsequent retirement, latest restriction result and delivered build.

## Delivered behavior

`checkpoints.py` now retries Windows error 1175 within the existing three-second/16-attempt bound. Previously it was excluded from the transient-error classifier, so an otherwise recoverable replacement stopped immediately. Microsoft documents that error 1175 retains both file names: [ReplaceFileW return values](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew). The specific external lock holder was not identified. Partial-outcome errors 1176/1177 still stop without blind retries. Locks, ACL preservation, durable staged receipts and original checkpoints are retained; there is no delete-first or permission-changing fallback.

Every new gflow image submission uses the version-pinned quote guard. After the prompt and references are ready, it reads the actual Direct Generation settings and requires Nano Banana 2.1, 16:9, x1 and a unique visible “Generating will use 0 credits” quote. Missing, nonzero, ambiguous or unknown wording stops before submit. It uses rendered label text because Flow's Material icon and label concatenate as `imageImage` in raw `textContent`.

The provider requires a fresh, request-bound quote receipt before accepting success. Agent/legacy generation routes and a second submit in the same CLI process are refused. The upstream CLI arguments and download/reference logic are retained. The small private composer hook is pinned to 0.118.0 and fails closed when incompatible; installed upstream packages are unchanged.

The launcher also neutralizes upstream's default automation-hiding flag and `navigator.webdriver` override, keeps normal automation identity visible and enables Chrome sandboxing. It does not try to remove Google's restrictions. This change means the previously successful live image is not sufficient proof of live compatibility under the final launcher.

## Verification

- 50 targeted offline checkpoint/Flow tests passed, including actual Windows sharing locks, thread/process writers, interrupted requests, crash recovery, pause/cancel/resume, completed-image skipping, and missing/stale/nonzero/duplicate quote receipts.
- 89 broader offline tests passed for original script preservation, provider settings/resume, Gemini recovery, API accounting, narration helpers, alignment, timing, rendering and editable Modern CapRocket export. No Gemini or Deepgram service requests were made.
- The pinned gflow module plus real local Chrome DOM test blocked seven unsafe/missing quote cases; verified normal automation identity and sandbox configuration; blocked a second submit and Agent/legacy routes. The only accepted submit was a local counter. No live generation requests.
- A copy of the previously failing completed project resumed successfully with a provider that forbids every generation/recovery call. Its completed image was skipped and retained.
- A read-only check against the separate live acceptance project verified Direct Image settings and the zero-credit quote. No prompt was entered, reference uploaded or generation submitted.
- The rebuilt standalone passed its actual application test with isolated test settings/workspace: bundled engine, pinned quote guard, DPAPI, optional character reference, disabled-generation gate before planning, and no Codex environment. All 46 bundled engine Python files match source.
- 115 protected original project files match the pre-change backup. The existing acceptance image checksum is unchanged. The original scene-001 request was not retried and its production image remains absent.

## Operational status

The requested fixes and offline/application checks pass. **The system is ready for a controlled acceptance run, not certified for unattended full production.** No additional images were authorized or generated during this work. The generation gate remains disabled.

The final normal-browser/quote-guard path needs a separately approved one-image live acceptance test before a long batch. Existing uncertain legacy scene-001 jobs remain preserved for manual reconciliation; changing providers does not reset or resubmit them. Full-length batch reliability and full-duration 4K rendering were not revalidated here. Google may still restrict automation; any restriction must stop production.

The new build is a separate `studio/release/MoneyAtlasStudio-Standalone-20261215` directory. Launch its `MoneyAtlasStudio.exe` with the complete directory intact. Previous application builds, profiles, projects and both older gflow installations remain preserved. Source changes are published only after staged-source and complete-history secret scans; executable bundles, settings, browser data, media and project caches stay local.
