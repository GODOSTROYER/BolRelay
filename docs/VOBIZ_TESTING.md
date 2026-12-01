# Vobiz phone handover: test branch

This branch adds a real Vobiz REST/WebSocket adapter, selectable Sarvam or Gnani speech recognition and synthesis, a persistent phone handover service, and a browser control panel. **No real PSTN call, live Sarvam or Gnani response, or target-worker session has been verified for this branch.** Automated provider tests use explicit HTTP/WebSocket fixtures. The keyless rehearsal is typed and never presented as a telephone call.

The branch is based on `a21cc750b34fc8c67a48c1a63e3ff45ec69116a8`, the existing interpretation/revision-safety draft PR. It does not merge either change into main.

## Try the workflow without credentials

```bash
git clone https://github.com/GODOSTROYER/vakya-hackathon.git
cd vakya-hackathon
git switch codex/vobiz-handover-test-2026-11-30
docker compose up --build
```

Open `http://localhost:3000`. No `.env` is required. Alternatively, on Node 24:

```bash
npm ci
npm run build
npm start
```

1. Open the synthetic dispatch handover and the outgoing/control view.
2. In **Phone handover**, choose **Try rehearsal** and approve sharing the displayed plan.
3. Start the rehearsal. Enter an incorrect plan such as “I will send all ten parcels after 3 PM.” It must remain unresolved.
4. Enter “I will send eight Nagpur parcels after 3 PM. I will hold two Joshi parcels until the address is confirmed.” A matching explanation is still not an acknowledgment.
5. Enter **confirm handover**. Review the result and explicitly apply it to the board.
6. Change an instruction. The previous phone result cannot approve the new local plan. Review and publish the updated instructions; the phone channel asks for a fresh explanation of the complete short plan.

English, Hindi and Marathi prompts are implemented. The local interpreter is bounded: see the existing evaluation limitations in [VOBIZ_COMPARISON.md](VOBIZ_COMPARISON.md). Rehearsal checks neither speech recognition nor phone audio. It runs entirely in the browser with the same checks and prompts (`src/phone/service.ts`), so it works the same on Vercel, Docker or a static host. The session stays in that tab (`sessionStorage`), survives a reload, and is never sent to the server. Live calls still use the server.

## Configure a real requested call

Vobiz supplies the telephone connection. The selected speech provider, Sarvam or Gnani, supplies both speech-to-text (STT) and text-to-speech (TTS). Vakya's domain engine decides whether the stated plan matches; the carrier and speech provider cannot mark it confirmed.

Copy `.env.example` to `.env` and set the following on the server.

| Variable                            | Purpose                                                                                                         |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `VOBIZ_AUTH_ID`, `VOBIZ_AUTH_TOKEN` | Vobiz account API authentication                                                                                |
| `VOBIZ_CALLER_ID`                   | Your enabled Vobiz service number in E.164 format                                                               |
| `VAKYA_PHONE_SPEECH_PROVIDER`       | `sarvam` (default) or `gnani`; selects both live-phone STT and TTS                                              |
| `SARVAM_API_KEY`                    | Required only when `sarvam` is selected                                                                         |
| `GNANI_API_KEY`                     | Required only when `gnani` is selected                                                                          |
| `VAKYA_PUBLIC_URL`                  | Public HTTPS origin forwarding HTTP and WebSocket traffic to this Node server, e.g. `https://phone.example.com` |
| `VAKYA_PHONE_SECRET`                | Separate random signing secret of at least 32 characters                                                        |
| `VAKYA_PHONE_ACCESS_TOKEN`          | Separate operator token of at least 24 characters; enter this in the app's live-phone panel                     |
| `VAKYA_PHONE_ALLOWED_NUMBERS`       | Comma-separated E.164 numbers belonging to consenting test recipients/callers                                   |

Generate different random values for the two application secrets, for example with `openssl rand -hex 32`. Never put credentials in `VITE_*` variables, frontend code, a commit, or a screenshot.

Both speech API keys may be stored on the server, but only the selected provider's key is required. There is no automatic failover to the other provider. Change `VAKYA_PHONE_SPEECH_PROVIDER` to switch both STT and TTS, then restart the Node service or recreate the container. For Compose, use `docker compose up -d --build --force-recreate`; a container restart alone does not reload its environment. Apply the same restart or recreation after changing keys or other environment settings.

When `sarvam` is selected, the default models are `saaras:v4` and `bulbul:v4-flash`; the validated configuration also supports the documented v3 variants. `SARVAM_STT_MODEL`, `SARVAM_TTS_MODEL`, and optional `SARVAM_TTS_SPEAKER` apply only to this provider.

When `gnani` is selected, the adapter uses the documented REST APIs for **Prisma v3.0** recognition and **Timbre v3.0** synthesis with the **Sunaina** voice. These Gnani model and voice settings are fixed in this branch. Both provider options use the existing English (`en-IN`), Hindi (`hi-IN`), and Marathi (`mr-IN`) phone-language choices. Each adapter validates mono PCM/WAV before phone playback; choosing a provider does not establish live audio quality or language accuracy.

Once configured:

1. Select **Live phone · Vobiz**, enter the operator token, review the short plan and share it.
2. Enter your ordinary mobile number, which must also be in the server allowlist. The Vobiz number is the caller ID; the mobile is the recipient.
3. Confirm that the recipient agreed and press **Call this number**. Loading the page or refreshing it never dials automatically.
4. Speak the plan, correct any unresolved meaning, and explicitly say the acknowledgment phrase when the agent requests it.
5. Watch the same server session's original recognized text and comparisons in the dashboard. Review before applying the result to the browser board.

Configuration completeness is not evidence that the carrier or speech service works. Validate caller ID, codec, actual callback headers, recognition, latency and hangup on your provisioned account and selected speech provider before recording the final demonstration.

## Optional incoming-call test

Use an existing inbound-enabled Vobiz number. Trial and certain number types may not support incoming calls; verify the account's actual route. The first branch uses a **per-session Answer URL**, not a shared PIN/menu system.

In the live session, generate the incoming-call Answer URL. In the Vobiz console, configure an XML Application's Answer URL to that URL with method **POST**, and attach your number. Only callers in the allowlist are accepted. Vobiz fetches signed answer XML and opens a separately signed, call-bound WebSocket.

The URL is temporary (normally about twenty minutes at the default call limit) and bound to a single prepared call. Generate and configure a new URL for another incoming test, after publishing changed instructions, or after a server restart. Provider bindings and callbacks are process-local even though the handover record is persistent.

For a quick repeated demonstration, requested outbound calls avoid reconfiguring the incoming application's route for each session.

## What is authoritative

The SQLite record is authoritative for the **published phone handover snapshot**. The existing browser workspace still uses its local persistence. Publishing is explicit; a local edit is not silently sent to a live caller. The panel immediately blocks applying a result from older local instructions.

Phone results reach the browser board through explicit guarded application. Both the instruction key and local-change checks prevent replacement of newer local work. This is not a complete multi-user cloud migration of the browser application.

A changed published phone plan reopens the whole phone explanation. Selective preservation of unrelated browser confirmations is an existing, separate capability; this branch does not claim selective phone revalidation.

The session version also changes for a new physical call and restart recovery. Item revisions remain the revisions of the reviewed instructions.

## Bounds and failure behavior

- One to three short instructions per phone session; introduction at most 2,400 characters. A complete worker explanation must fit within twenty seconds. Overlong speech is discarded entirely, never accepted as a truncated prefix.
- `#` finishes the current utterance, `*` repeats the current prompt, and `0` ends the call. Keypresses never acknowledge instructions.
- A matching explanation and a separate explicit acknowledgment are required. Questioning or negated confirmation wording cannot acknowledge a plan.
- A changed instruction, a new physical call, a disconnected call or a cancelled interpretation cannot make a delayed result approve the current plan.
- The raw recognized text is shown for successfully checked turns. A failure before checking completes can lack a transcript record; audio is not archived by this implementation.
- Energy-based voice activity detection and REST speech calls need real noisy-phone validation. No subsecond latency or measured recognition accuracy is claimed.
- Client request IDs are retained for the session; retries never redial. If an initiating request has an unknown outcome, inspect the Vobiz call log before creating a new request.
- A connected signed carrier stream takes precedence over a late REST error. Hangup remains reserved until the provider confirms termination; an unknown hangup outcome blocks redial on that binding.
- A server restart marks previously active persisted sessions interrupted. Regenerate incoming routes; no call resumes or redials automatically.
- Callback verification requires Vobiz V1 (decoded form fields) and V3 (canonical URL and nonce), plus the application's expiring capability. This follows the production technical guide; it still needs an actual account capture during live validation.

The phone control API uses a random per-session capability; live creation, publication, calling, incoming routing, cancellation and deletion also require the operator token. Caller allowlisting limits the test route; it does not prove the named participant's identity.

## Storage and deployment

Use a long-running Node 24 process with HTTPS/WebSocket forwarding. The existing static/serverless deployment is not a host for this WebSocket/SQLite service. The Compose setup mounts `/app/.vakya` as a named volume; direct Node execution defaults to `.vakya/phone.sqlite`. `VAKYA_PHONE_DB_PATH` overrides it.

Session access expires after one day. Expired rows are removed at startup and when new sessions are created. The database and audio are excluded from Git and the Docker build context. The session access key is kept in browser session storage; the operator token is memory-only. Use a single application instance for this test branch; distributed call routing is not implemented.

## Verification commands and evidence

```bash
npm run check
npm run test:production
npx playwright install --with-deps chromium
npm run test:e2e
```

`tests/phone/` covers the domain/service, HTTP authority boundaries, persistent request history, restart recovery, Vobiz callback authenticity, codec/WAV handling, carrier call lifecycle, interrupted speech and stale asynchronous results. `e2e/phone.spec.ts` covers keyless rehearsal, guarded result application, publication/reload, and a mocked live UI. Its mocked scenario makes no telephone call.

CI additionally builds and starts Docker Compose without `.env`, then checks the homepage, health and phone capabilities. Check the linked PR's actual run; committed tests alone are not evidence of a pass. A mobile screenshot is retained as a browser artifact.

Before claiming live success, record actual attempts and outcomes: connections, correctly completed handovers, valid paraphrases accepted, wrong plans rejected, stale acknowledgments rejected, meaningful-response latency and cost per correct completion. Do not substitute fixture counts for these measurements.

## References and attribution

The existing Vobiz integration in the Vakya clinic-booking agent (GODOSTROYER/Vakya), a separate project by the same owner, informed the provider choice and requirements. This branch implements a new Node adapter; the clinic-booking agent's historical live-call reports do not validate this code.

- [Vobiz call creation](https://www.vobiz.ai/docs/call/make-call)
- [Vobiz stream events](https://www.vobiz.ai/docs/xml/stream/stream-events)
- [Vobiz callback validation](https://www.vobiz.ai/docs/concepts/validating-callbacks)
- [Sarvam transcription](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe)
- [Sarvam synthesis](https://docs.sarvam.ai/api-reference/text-to-speech/convert)
- [Gnani Prisma transcription](https://docs.gnani.ai/api/STT/speech-to-text)
- [Gnani Timbre synthesis](https://docs.gnani.ai/api/TTS/tts-inference)
- [Competitive assessment](VOBIZ_COMPARISON.md)
