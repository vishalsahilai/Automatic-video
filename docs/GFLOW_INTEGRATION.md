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
| Authentication status in the new isolated profile | Verified after normal manual sign-in |
| Reference-conditioned i2i on current Flow | One approved live image succeeded; one reference, no retry |
| 16:9, Nano Banana 2.1, x1, classic/direct mode, local output | CLI flags verified from installed help; request construction tested offline |
| Exact prompt and reusable local references | Offline tests verify unchanged arguments and per-scene refs |
| Numbered validated PNG publication | Offline CLI replay plus real FFmpeg tested; L001.png mapping retained |
| Restart/resume and completed-image deduplication | Offline tested with durable adapter records and batch checkpoints |
| Pause/resume after the first image | Offline tested across a three-image batch |
| Restrictions, rate limits and uncertain results | Mocked structured errors tested; no automatic fresh-submit loop |
| Updated standalone without Codex environment | Tested: bundled runtime, Settings UI, authentication-only status, DPAPI and generation gate |
| Actual live image generation/download through this adapter | Earlier image succeeded in 76 seconds; latest normal-browser standalone test was rejected with unusual activity/HTTP 403 after a verified zero-credit quote. No further generation authorized. |

The new adapter uses `image i2i` with local `--ref` paths or `image t2i` without a reference. It does not use `image batch`, which upstream's capability report marks unsupported on `flow.google.com`. It never selects the Gemini image API or a prompt tool. Existing Gemini/Qwen/OpenAI scene planning remains separate.

## Safety and isolation

Transport is the documented `ui_automation` path; visibility is explicitly headed and engine explicitly standard Playwright. The adapter disables experimental transports and wire reads/writes, removes proxy/AI credential environment variables, uses classic/direct mode and enforces a zero-credit ceiling. No patched browser engine or restriction-evasion feature is enabled. The new isolated environment is for dependency/data separation, not a means of clearing Google's restriction.

### Mandatory image quote gate

Upstream 0.118.0's `GFLOW_CLI_MAX_CREDITS` checks video quotes, not image quotes. Money Atlas therefore runs the unchanged public CLI arguments through its local `engine/src/money_atlas/flow/gflow_guard.py` launcher. The launcher pins version 0.118.0 and verifies the private `MigratedComposer.submit_images_and_observe` signature. This is an explicit, isolated compatibility dependency; an upstream interface change must fail closed and be retested, not silently fall back.

After references and exact prompt are ready, the guard opens the current Direct Image settings, verifies Nano Banana 2.1 / 16:9 / x1, and reads exactly one visible credit-cost label. Only the recognized English zero-credit quote permits the normal upstream submit path. Missing, ambiguous, localized/unrecognized or nonzero quotes stop without submitting. The pane must also close successfully. Each CLI process allows only one guarded image submit; Agent and legacy-host image routes are refused. No browser restrictions are bypassed and no installed upstream files are patched.

A sanitized quote receipt binds its timestamp and value to the durable request identity. The provider saves it with the job and requires exactly one fresh receipt before accepting a successful CLI result. Uncertain outcomes remain blocked; a quote is not an independent audit of Google's billing ledger. The global generation switch remains off until the user approves production.

The upstream client also hardcodes automation-hiding launch flags and a `navigator.webdriver` override. The launcher removes those flags at standard Playwright launch boundaries, keeps the Chrome sandbox enabled, and omits that override. The quote gate requires the real automation indicator. This avoids inheriting restriction-evasion behavior merely because it is a dependency default. The local browser test verifies these properties; generation under the revised launcher requires a separately approved live test. The earlier successful image does not establish that later configuration's live compatibility.

Run the actual pinned-module/local-browser guard test without generation:

```powershell
<isolated-gflow-python> -I scripts/test_gflow_quote_guard.py
```

All network traffic in that test is locally intercepted; only the downstream submit boundary is a counter. Separately run the engine checkpoint, Flow batch and gflow CLI integration tests. The Windows writer retries error 1175 with bounded backoff because `ReplaceFileW` retains both names on that error; it does not retry partial-outcome errors 1176/1177, delete the original, or change its permissions. Durable staged receipts survive exhausted locks.

The `gflow_generation_enabled` default is false. It is intentionally not enabled by the installer, authentication test or build. The workflow checks it before billable script planning. A successful login or an upstream update must not toggle it. One controlled live acceptance test must be separately approved after the existing restriction is resolved; the remaining scenes must not be enabled before that result is validated.

Errors are interpreted from the public JSON envelope: `type`, `class`, `charged`, `next_action`, `operation_id`, `retry_after` and completed media IDs. Restrictions stop; cooldown metadata persists; uncertain outcomes remain for review. CLI process timeouts do not authorize another submission.

Upstream reports no idempotent-submit guarantee, server-side cancellation, universal CLI image status/wait, or universal image download-by-ID recovery. The adapter therefore recovers confirmed local results/receipts and refuses blind regeneration when a submit intent has an uncertain outcome. This limitation is deliberate and remains operational debt until a supported reconciliation interface is validated.

## Preservation and source control

The original standalone and repositories remain unchanged. The current gflow-only build removes the old MCP provider and uses separate application user data. Existing batches freeze their provider config, so an unresolved legacy job is never transferred to gflow-cli. Retired batches stop for review. All real project data, browser sessions, encrypted settings and generated media remain outside Git. See [exclusive integration and update procedure](GFLOW_EXCLUSIVE.md).

The original integration passed 64 and 66 offline tests covering argument/result/error handling, three-image pause/resume and skipping, Windows checkpoint concurrency, provider switching, exact script preservation, cached audio, rendering and editable CapRocket export. The separate actual-application test checks bundled dependencies, encrypted settings and the gate preventing planner/image calls. Subsequent quote-guard and checkpoint fixes are tested offline; no additional live images, AI/narration requests or Slack messages are authorized by those tests.

The new standalone incrementally reuses a verified existing Python/Node/FFmpeg/editor bundle. Rebuilding from a completely fresh machine without a baseline binary bundle remains future work; this repository includes the complete current source and inherited build scripts rather than claiming a new installer was tested.
