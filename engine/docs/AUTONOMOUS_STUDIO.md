# Independent Money Atlas Studio

Launch the standalone `MoneyAtlasStudio.exe`, open **Settings** once, then enter a video title and complete script and click **Generate Video**. The new workflow does not invoke Codex, ChatGPT, a coding agent, or a hosted MCP service.

## One-time setup

- Select OpenAI, Qwen or Google Gemini, enter your own API key(s) and an available vision-capable model that supports Chat Completions JSON output. No model is silently chosen for you. Qwen's API key and endpoint must be from the same region; workspace-specific Alibaba endpoints are supported.
- Configure Deepgram key, voice/model, v1/v2 Speak endpoint and speed. Existing legacy `.env` credentials remain available for older projects. New credentials entered here are stored with Windows DPAPI encryption.
- Set the Google Flow project URL, Chrome executable, dedicated profile folder and port. Save Settings and use **Open Saved Flow Browser** to sign in normally and handle any required rights confirmation yourself. The standalone default profile/port is separate from both gflow installations and the earlier isolated profile.
- Choose the default Alex character-reference image. Each new project snapshots and hashes its reference so changing the global default cannot alter an existing batch.
- Optionally enter a Slack incoming webhook and enable completion notification.
- Choose output resolution, FPS and cover/contain/blurred-background sizing.

OpenAI API billing is separate from a ChatGPT subscription ([official quickstart](https://developers.openai.com/api/docs/quickstart)). Qwen uses the documented OpenAI-compatible API ([Alibaba documentation](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope.md)). Each service's normal account, billing, quota and authentication requirements still apply.

## Production workflow

1. Create a short, unique local project ID. Store the exact original script and its SHA-256; titles do not become unsafe or excessively long Windows paths.
2. Split the script into exhaustive source spans. The selected model chooses numbered span endpoints. Python builds each narration line from the original text; model-generated rewritten narration is never accepted. All source characters and punctuation are checked for coverage. Only caption display whitespace is normalized.
3. Ask the same provider for one visual prompt per line. Validate unique, ordered scene IDs and cache each request's successful result. Invalid JSON, missing IDs or failed coverage stops production before image generation.
4. Run the existing sequential Google Flow provider with the saved character reference. Original downloads and hashes are retained inside the video project. Publish numbered PNGs at their original dimensions using the existing pipeline naming scheme.
5. Use the existing Deepgram engine and its per-chunk audio cache. Reuse existing narration rather than issuing another request on resume.
6. Reuse the current canonical-audio, Faster-Whisper, alignment, timeline, caption and rendering pipeline. Rendering fits the canvas without destructively resizing original assets. Existing automatic motion and effect behavior remains in place.
7. Validate the final MP4 and export the fully editable native Modern CapRocket project.
8. Send the configured Slack completion message after both outputs exist. No channel-wide mention is added. A webhook response that is uncertain is not retried automatically.
9. Show the video for review. **Approve Video**, then **Save Approved MP4** to save a copy. The complete editable project and all original media remain in the project workspace. **Edit in CapRocket** opens the bundled modern editor, or the existing editor for the legacy build.

## Persistence and controls

`automation/job.json` records status, stage, progress, input hashes, nonsecret creative settings, notification state and final artifact paths. `automation/planning/` holds validated model responses. Existing `flow/`, TTS, transcription and render caches remain the sources of truth for their own stages.

Pause/cancel completes the current external request or render stage safely and stops before later stages. Resume reuses completed work. It does not silently regenerate missing/modified completed images or repeat an uncertain Google request. API credentials can be corrected in Settings; unfinished AI planning requests use the currently saved provider, model, API key and base URL; completed planning results remain cached. Jobs retain their original voice, script and reference choices. Create a new project to change creative settings. Completed projects return immediately without repeating planning, images, narration, rendering or notifications.

Provider/network failures produce actionable errors and leave checkpoints. A stateless AI request whose response was lost may be billed even though its result was not saved; there are no automatic HTTP retries. User-requested resume can repeat only that uncached planning request. Deepgram retains the existing chunk cache. Slack uncertainty is preserved to avoid duplicate messages.

## Google Flow session tracking

New submissions carry a unique request marker in the Agent instruction, explicitly excluded from rendered image text. Jobs save that marker, the complete prompt, visible Agent session title and matching reply/screenshot before any reload. Reply parsing requires the complete prompt instead of a shared prefix/suffix. Recovery restores a uniquely identified session and checks the exact tracked request. If it cannot establish identity, it stops for review without submitting again.

The old job `mxko1p5p-b786bf` has no such identity. Its bytes and checkpoint were preserved; recovery refuses to connect/reset/resubmit it automatically. This update does not claim to resolve that old provider outcome. New live session tracking still requires a controlled acceptance test after normal Flow setup. If Flow does not persist an identifiable session, manual review remains necessary.

## Security and local independence

Settings are encrypted with Windows DPAPI for the current Windows account in the app's user-data directory (`settings.dpapi`). Saved key values are never returned to the renderer; it receives only configured/not-configured flags. Blank secret fields retain existing values. Credentials do not enter project manifests, model prompts or command-line arguments. Keys are passed only to the appropriate HTTPS API or existing narration engine. Qwen endpoints are restricted to official Alibaba hosts; API redirects are refused. No plaintext fallback is used if decryption fails.

Legacy `.env` files are deliberately not deleted or migrated silently. Their existing plaintext secrets remain a legacy concern; new Settings credentials are encrypted. DPAPI data is account-bound: another Windows account needs to enter its own credentials.

The standalone folder bundles Python, its installed dependencies, Node, the local Flow MCP implementation, FFmpeg/FFprobe and Modern CapRocket. Python/Node module paths were verified inside that folder with development paths disabled. No system Python, Node, Codex installation or development checkout is required at runtime. Keep the entire folder together. Chrome and internet access to the selected services are still required. Faster-Whisper model weights use the normal local cache and may need a first-use download.

The standalone default workspace is the current user's Videos/MoneyAtlasStudio folder. The legacy Studio build and existing repositories remain available. Existing Video_027 and the separate gflow installations are not migrated or overwritten.

## Testing scope

Offline checks cover DPAPI roundtrips, source fidelity, both API request contracts, malformed response rejection, checkpoints, pause/resume, unknown-job protection, actual cached-audio synchronization/rendering, native project export, notification order/deduplication and approval. Electron tests cover the real settings/creation/approval/save IPC with a stubbed billable worker. The standalone runtime test renders a real cached-media video with bundled Python/FFmpeg and opens it in the bundled editor.

No live Qwen/OpenAI, new Deepgram, Google generation or Slack request was used for these staged checks. A successful live raw-script-to-video run is not claimed. Flow's unresolved earlier job and provider availability remain live blockers. Long custom workspace paths can still hit Windows/FFmpeg limitations; the short default workspace and project IDs avoid the previously observed export-backup path issue.

## Project character references and AI connection checks
Create Video supports PNG/JPG/WEBP uploads, preview, replace/remove and optional Settings default. A valid reference is required to generate; choose another reference after removing it. Its original bytes are copied to automation/character-reference.* before planning. The saved copy survives restart and is passed to Flow. Visual-prompt requests include a resized copy of that image; segmentation remains text-only. Completed planning caches are preserved when changing providers; only unfinished requests use the saved provider/model/endpoint/key. Models must support image input for prompt generation. Test API Connection saves current settings and sends only GET /models; it tests authentication/model visibility, not completion quota or JSON/vision inference. No live provider test was performed during development.

## API Usage and token optimization
Settings has per-video input/output token limits, a per-request output cap, visual style, and manually supplied input/output/cached-input USD-per-million rates for each selected provider/model. Blank prices mean unknown cost. A request snapshots its model and configured rates, so changing providers later does not reprice prior requests.

Planning caches validated source boundaries and individual visual prompts. Existing completed batch caches are reused. Partial prompt responses retain valid completed scene IDs; resume sends only missing scenes. The original source script is never compressed, paraphrased or replaced. JSON requests omit formatting whitespace; responses use compact ID/prompt pairs while retaining concrete visual detail. Prompt requests send only the relevant scene text, title, style and an API-sized copy of the selected character image. Narration still uses the exact original script.

`automation/planning/api-usage.json` records provider-reported input/output/cache-hit tokens and estimated cost. Durable `responses/` receipts prevent charging again if interrupted between receipt and stage commit. Missing usage is marked unmeasured, not counted as zero usage; conservative reservations still consume the budget. Earlier checkpoints cannot reconstruct historical token counts. Unknown outcomes halt further calls for manual review.

Budget admission reserves text UTF-8 bytes plus overhead and a model-dependent vision allowance (8192 tokens), plus the configured capped output allowance. Reservations are estimates, not exact tokenization; actual vision/reasoning usage and provider billing can differ. After a response, actual reported usage replaces the reservation, and subsequent requests stop at the limits. This is an application safety budget, not a guaranteed provider-side dollar cap.

RTK terminal filtering and provider token usage are separate. The local RTK CLI is present but `rtk-proxy.exe` is absent. Upstream documents OpenAI Chat Completions as measurement/pass-through only, without compression; Qwen uses that same dialect, requires a correctly configured Alibaba upstream, and was not tested through a real RTK daemon. A loopback mock verifies our Python HTTP contract only. Proxy routing is locked off; arbitrary upstreams, redirects and environment proxies are disabled for credential-bearing API requests. No proxy was installed, configured or supplied real credentials. See the implementation report for source links and remaining verification requirements.

## Google Gemini provider
Settings supports Gemini model ID and six optional keys. Credentials remain encrypted in the existing Windows DPAPI vault and are never returned to the renderer or written into projects/logs. At least one configured key is needed for generation. Test API Connection / Test Key N fetches model metadata, not generated text, and cannot verify generation quota or structured-output inference.

Gemini uses the official native REST generateContent endpoint with x-goog-api-key headers, responseSchema JSON constraints and the same source-span validation/caches as existing providers. Segmentation is text-only. Visual-prompt requests include relevant scene text, style and the selected reference image; the original project-local reference continues directly to Flow unchanged. No SDK installation or coding-agent runtime is needed.

Per-user gemini-state.json beside settings.dpapi stores active slot, safe last error, per-key usage, fingerprints and cooldowns, never API key values. The first configured key is selected from Key 1 onward; an invalid/expired credential can fail over sequentially, at most six distinct keys per logical request. Duplicate copies of a key are not tried twice. Active key and cooldowns survive restart. Key 1 is reconsidered on Resume/testing after its cooldown expires; there is no background billable retry loop.

Google quotas are project-scoped. Because project ownership cannot be inferred securely from key strings, every quota/rate/billing/project-access error blocks all six slots. Retry-After (seconds/date), provider RetryInfo and daily-limit signals determine a conservative cooldown. Editing keys or restarting does not erase this shared cooldown. Restrictions, server errors and unknown/time-out outcomes never rotate to another key. Unknown generation outcomes also remain blocked by the durable per-video request ledger after cooldown expiry until manually reviewed.

When no eligible key remains, the job pauses, saves completed work and records the interruption. Optional Gemini pause alerts use the saved Slack webhook independently of the completion-notification toggle. Delivery intent is saved before sending; sent or uncertain deliveries are not repeated for the same interruption. A confirmed generation success ends that interruption. No automatic resume or real Slack alert was run during development.

Usage records consume Gemini usageMetadata: prompt tokens (including cached tokens), cachedContentTokenCount and generated+thought tokens. Cost estimates use your configured Gemini rates; missing usage or pricing remains unknown. Response receipts, budget controls, key-status persistence and request locks reuse the Windows-safe checkpoint implementation. Completed work survives provider switches and key changes.

Verified with mocked transports, loopback-only HTTP, encrypted-vault tests, cached-media rendering/native export, and actual standalone executable/restart tests. Real Google credentials/model/quota availability and live generation remain unverified. References: https://ai.google.dev/gemini-api/docs/rate-limits ; https://ai.google.dev/gemini-api/docs/structured-output ; https://ai.google.dev/api/generate-content ; https://ai.google.dev/api/models .

## Gemini HTTP 503 recovery
Explicit HTTP 503 service-unavailable responses now retry the same request/key after 30, 60 and 120 seconds, with any longer Retry-After/RetryInfo guidance honored. A quota-bearing 503 is treated as quota, not a service retry. All key/project cooldowns remain in force; no quota rotation occurs. Requests persist retry counts/deadlines, and the dashboard displays attempts/countdown. Pausing or restarting during backoff retains the remaining bounded retry cycle. Only the affected API request retries; completed script boundaries/prompts/receipts remain cached.

After three automatic retries are exhausted, production pauses and sends one configured Slack pause alert. Resume does not silently reset an exhausted cycle. Retry Request starts a fresh cycle only after the application's duplicate-charge warning is accepted. Network timeouts and other genuinely uncertain outcomes never auto-retry. Retry authorization is tied to one exact request hash, stored durably and consumed before sending; old uncertain usage remains visible/unmeasured, and completed receipts are always reused. Earlier 503 failures lack usage metadata, so extra attempt reservations consume the application's budget and their billing cost is not assumed to be zero.

The repair helper gemini_recovery.repair_legacy_503 only migrates one latest unknown Gemini request when its own saved log identifies an explicit 503, matching request count/timing/key, and there is no completed/staged receipt. It verifies original script/reference hashes. No API call is made during repair. Other uncertain requests require explicit Retry Request review. Production project MA_f792a7d75397 was backed up and repaired with its two completed segmentation responses preserved; it remains paused for user-initiated Resume.

## Flow navigation and current composer recovery
A configured project can return an HTTP-200 shell and later redirect to /404?reason=project. The adapter now waits for account/project workspace DOM and reports PROJECT_NOT_FOUND rather than waiting 45 seconds for a composer on the error page. It recognizes the current ProseMirror textbox, inline/side-panel Agent controls and an explicit Start generation button. Submission is one button click; uncertain acceptance never triggers a fallback Enter or second click.

Current reference assets are role=option entries. A selected existing asset may attach immediately, while a new upload can require Add to prompt. Both transitions are observed. Unique content-hash-named staged references are reused inside the project instead of re-uploaded for every image. Manual Rights to use this image declarations are never accepted by the application; it preserves the review tab and stops without submission until you complete them yourself.

The inaccessible legacy Flow project for MA_b29b3ca5dd87 was replaced with a dedicated accessible project after verifying there were no image jobs, receipts or outputs. The original destination/fingerprint is recorded. All 65 prompts and API caches remain intact. The rebind helper refuses any batch with submission/completion evidence. Saved Flow settings now reference the accessible destination; other credentials/settings are preserved. The video remains paused for explicit Resume Video.

Prepare-only validation reached the actual current Chrome composer, attached the user-confirmed reference, selected Nano Banana 2.1/16:9/one output and filled the first saved prompt. It did not click Start generation or create a generation job. Existing uploaded-reference media download was verified independently; it is a QA artifact, not a generated scene. Live generation/export of the 65-image video remains untested in this no-credit validation stage.
