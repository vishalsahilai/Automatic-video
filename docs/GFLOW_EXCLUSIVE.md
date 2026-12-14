# Exclusive gflow image integration

## Scope and preservation

The active application uses only the public CLI of [ffroliva/gflow-cli](https://github.com/ffroliva/gflow-cli), currently verified at **0.118.0**. The former ParkSangGwon Google Flow MCP provider, SDK source, portable Node runtime used solely by that provider, old browser/CDP controls, provider selector, and obsolete diagnostic/reset scripts are removed from the active build/source. The SDK and its license remain in the recovery backup and Git history. Upstream gflow's own packaged dependencies are kept intact; its optional MCP server is not invoked by Studio.

The Python planning, narration, synchronization, captions/effects, FFmpeg, editable Modern CapRocket export and Slack pipeline remain in place. The offline replay class is a test fixture, not an available application provider. The production factory accepts only gflow configurations.

The new application uses its own `MoneyAtlasStudio-GflowExclusive` data directory, copying encrypted settings once from the previous installation. Credentials and source settings are not decrypted into a plaintext migration file. Hidden obsolete preference fields are retained in encrypted storage for recovery but are no longer returned to the UI or used by image generation. Existing projects, references, numbered files, API caches and checkpoints are not rewritten by this migration.

Existing batches retain their recorded provider/runtime ownership. A retired or ambiguous batch is blocked before planning/image submission with `LEGACY_PROVIDER_RETIRED`; no automatic provider transfer, unknown-job reset or scene-001 retry occurs. Confirmed completed gflow images continue to be skipped. Pause/cancel finish the current request before stopping subsequent scenes; they cannot cancel a server-side generation. Uncertain submissions require review.

## What the two live tests establish

| Observation | Earlier successful test | Latest standalone acceptance |
|---|---|---|
| Provider | gflow-cli 0.118.0 | gflow-cli 0.118.0 |
| Old Node MCP provider involved | No | No |
| Input | One Alex reference, one prompt | One Alex reference, a different prompt/project |
| Settings | Direct Image, Nano Banana 2.1, 16:9, x1 | Same mandatory settings |
| Zero-credit evidence | Separate live UI preflight | Automatic request-bound pre-submit receipt |
| Browser behavior | Upstream defaults, later found to hide automation identity | Normal automation identity, sandbox enabled, upstream hiding disabled |
| Result | Downloaded 1376 × 768 image, command approximately 76 seconds | HTTP 403 / gRPC 7, `PUBLIC_ERROR_UNUSUAL_ACTIVITY`; `charged: no`; no image; whole Studio operation approximately 181 seconds |

These were not controlled experiments: prompt, project, timing and account state also differed. The evidence does not identify the cause of rejection or show that the old MCP provider caused it. Removing that provider cannot guarantee recovery. Reintroducing automation hiding, alternate transports or repeated submissions is not a permitted remedy.

## Necessary local adapter versus upstream

Upstream package files are unmodified. The application passes documented CLI arguments through a small local guard because upstream 0.118.0's credit ceiling checks video, not image quotes. After exact prompt/reference attachment, the guard requires Direct Image / Nano Banana 2.1 / 16:9 / x1 and a unique visible zero-credit label. Unknown/localized, missing, ambiguous or nonzero quotes stop. A timestamped request-bound receipt is required before accepting a successful result. The guard refuses Agent/legacy submission routes and a second submit in one process.

The launcher neutralizes upstream's automation-hiding defaults and preserves the normal browser automation indicator and sandbox. It does not patch the browser, spoof identity, solve CAPTCHAs, rotate proxies or bypass restrictions. These safety hooks are retained deliberately; the migration adds no generation transport or browser workaround.

## Independent, reviewed updates

1. **Check only:** Settings queries the official GitHub releases endpoint without API keys, cookies, GitHub tokens or inherited proxy credentials. Network/rate-limit failures leave the current installation untouched. Nothing runs automatically on startup.
2. **Preserve the installed runtime/profile:** a candidate must use a new environment and separately selected data directory. Neither the installer nor application upgrades an existing environment.
3. **Review compatibility:** `engine/src/money_atlas/flow/gflow_verified.json` is the local reviewed compatibility registry. Only 0.118.0 is currently verified. A future profile must retain a pinned dependency lock and pass the CLI/error/reference/download/zero-quote/browser-safety regression checks. A matching private composer signature is necessary, not sufficient proof of compatibility.
4. **Install separately:** `scripts/install_gflow.py --destination <new-directory> --version <reviewed-version>` accepts only registered versions with a local reviewed lock; unknown versions are refused before creating an environment or invoking pip. No new version was installed during this migration.
5. **Select explicitly:** Settings exposes the isolated Python path, verified version, profile and data directory. Compatible reviewed CLI updates can therefore be deployed without rebuilding Electron/CapRocket or replacing the planning/rendering engine. If the upstream CLI/composer contract changes, the small guard requires a reviewed code update; arbitrary future compatibility is not promised.
6. **Validate:** authentication and offline guard tests first, then an explicitly approved single-image test after restrictions are resolved through normal use. The generation gate remains disabled. Existing batches keep their old configured runtime; old verified profiles/runtimes must remain available for recovery.

The baseline package and both older gflow installations are preserved. No new live image, Gemini/Deepgram request or full-production batch is part of this migration.

The delivered standalone is `studio/release/MoneyAtlasStudio-GflowOnly/MoneyAtlasStudio.exe`. Keep the complete bundle together. The previous builds remain recovery options; the incomplete first candidate is not the delivered application.
