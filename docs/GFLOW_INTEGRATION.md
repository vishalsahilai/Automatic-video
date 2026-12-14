# gflow-cli 0.118.0 integration status

The stable PyPI package and tag were verified on 2026-12-14. Pinned source: `ffroliva/gflow-cli`, `v0.118.0`, commit `dc6fc86474bfb27c4579ae40cbd821dc131acf66`. The dependency lock records the versions actually installed into a new Windows Python 3.12 environment. No existing gflow installation was upgraded.

Reviewed upstream release documentation:

- [DIRECT_TRANSPORT.md](https://github.com/ffroliva/gflow-cli/blob/v0.118.0/docs/DIRECT_TRANSPORT.md)
- [BROWSER_MODES.md](https://github.com/ffroliva/gflow-cli/blob/v0.118.0/docs/BROWSER_MODES.md)
- [ERRORS.md](https://github.com/ffroliva/gflow-cli/blob/v0.118.0/docs/ERRORS.md)
- [ACCOUNT_SAFETY.md](https://github.com/ffroliva/gflow-cli/blob/v0.118.0/docs/ACCOUNT_SAFETY.md)

## Measured versus documented

| Capability | Status |
|---|---|
| Pinned version/import and public CLI help | Tested locally: 0.118.0 |
| Capabilities JSON | Tested locally; upstream declares partial support |
| Authentication status in the new isolated profile | Tested; login required, not authenticated |
| Reference-conditioned i2i on current Flow | Documented by upstream; not live-tested here |
| 16:9, Nano Banana 2.1, x1, classic/direct mode, local output | CLI flags verified from installed help; request construction tested offline |
| Exact prompt and reusable local references | Offline tests verify unchanged arguments and per-scene refs |
| Numbered validated PNG publication | Offline CLI replay plus real FFmpeg tested; L001.png mapping retained |
| Restart/resume and completed-image deduplication | Offline tested with durable adapter records and batch checkpoints |
| Pause/resume after the first image | Offline tested across a three-image batch |
| Restrictions, rate limits and uncertain results | Mocked structured errors tested; no automatic fresh-submit loop |
| Updated standalone without Codex environment | Tested: bundled runtime, Settings UI, authentication-only status, DPAPI and generation gate |
| Actual live image generation/download through this adapter | **Not attempted**; disabled pending restriction resolution and explicit test approval |

The new adapter uses `image i2i` with local `--ref` paths or `image t2i` without a reference. It does not use `image batch`, which upstream's capability report marks unsupported on `flow.google.com`. It never selects the Gemini image API or a prompt tool. Existing Gemini/Qwen/OpenAI scene planning remains separate.

## Safety and isolation

Transport is the documented `ui_automation` path; visibility is explicitly headed and engine explicitly standard Playwright. The adapter disables experimental transports and wire reads/writes, removes proxy/AI credential environment variables, uses classic/direct mode and enforces a zero-credit ceiling. No patched browser engine or restriction-evasion feature is enabled. The new isolated environment is for dependency/data separation, not a means of clearing Google's restriction.

The `gflow_generation_enabled` default is false. It is intentionally not enabled by the installer, authentication test or build. The workflow checks it before billable script planning. A successful login or an upstream update must not toggle it. One controlled live acceptance test must be separately approved after the existing restriction is resolved; the remaining scenes must not be enabled before that result is validated.

Errors are interpreted from the public JSON envelope: `type`, `class`, `charged`, `next_action`, `operation_id`, `retry_after` and completed media IDs. Restrictions stop; cooldown metadata persists; uncertain outcomes remain for review. CLI process timeouts do not authorize another submission.

Upstream reports no idempotent-submit guarantee, server-side cancellation, universal CLI image status/wait, or universal image download-by-ID recovery. The adapter therefore recovers confirmed local results/receipts and refuses blind regeneration when a submit intent has an uncertain outcome. This limitation is deliberate and remains operational debt until a supported reconciliation interface is validated.

## Preservation and source control

The original standalone and repositories remain unchanged. Development and the new build use a consolidated checkout with separate application user data. Existing batches freeze their provider config, so an unresolved legacy job is never transferred to gflow-cli. All real project data, browser sessions, encrypted settings and generated media remain outside Git.

Two offline regression runs passed 64 and 66 tests, including gflow argument/result/error handling, three-image pause/resume and skipping, Windows checkpoint concurrency, provider switching, exact script preservation, cached audio, rendering and editable CapRocket export. The separate actual-application test confirms the generation gate prevents planner and image calls. No paid API call, live gflow generation or Slack message was sent during this integration.

The new standalone incrementally reuses a verified existing Python/Node/FFmpeg/editor bundle. Rebuilding from a completely fresh machine without a baseline binary bundle remains future work; this repository includes the complete current source and inherited build scripts rather than claiming a new installer was tested.
