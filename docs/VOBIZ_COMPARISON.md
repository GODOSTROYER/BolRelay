# BolRelay with Vobiz: provisional independent comparison

**Status: provisional.** Prepared for `codex/vobiz-handover-test-2026-11-30` on 30 November 2026 IST. The reviewed changes were not yet a finalized, CI-verified commit. Update the release evidence row below with the exact commit and run before treating this document as a release assessment.

This review was performed by a separate reviewer within the implementation team. The reviewer inspected the competing repositories, wrote adversarial service tests, and reported a confirmation defect for the implementer to fix. This is not an external certification or an organizer assessment.

## Assessment

BolRelay has a credible, specific product proposition: compare a recipient's independently stated next actions with a reviewed handover, expose consequential differences, and bind acknowledgment to the current instruction version. Vobiz adds a telephone channel to that workflow. It does not by itself create a new product category.

The strongest distinction in this sample is the combination of quantity/time/hold comparison, original transcript evidence, explicit acknowledgment, and rejection of stale answers after instructions change. The browser domain also preserves unaffected confirmations when a particular item changes. **The phone channel currently reopens the entire published plan after a change.** These are different behaviors and must be presented separately.

The branch has substantial implementation and automated evidence. It has no observed real PSTN call, real speech-provider round trip, or target-worker evaluation in this review. Its delivery score and placement remain provisional pending final CI. Even a completely green CI run will not establish those live outcomes.

The largest remaining product risk is excessive clarification, not a missing integration. Rerunning the existing synthetic text corpus produced 62 false alarms among 123 expected-agreement item judgments. Asking for a complete phone explanation after every failed attempt can magnify that friction. A narrow, honestly described phone demonstration is appropriate; broad natural-language reliability is not established.

## What the branch implements

| Area                | Observed implementation                                                                                                                          | Evidence boundary                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Phone session       | Server-side SQLite record of a published handover, version, prompts, original recognized text, and outcome                                       | Server authority applies to this call snapshot. The rest of the application is not a fully synchronized cloud workspace. |
| Browser integration | Review before publication; session polling; explicit application of results to the local board; instruction-key and local-change guards          | Applying a result is an owner action. It is not an automatic team-wide synchronization mechanism.                        |
| Vobiz transport     | Call API integration, signed provider callbacks, call-bound streaming capabilities, audio conversion, cancellation, and bounded sessions         | Provider contract tests and injected doubles do not demonstrate a real Vobiz call.                                       |
| Speech              | Sarvam STT/TTS adapters; original recognized text passed to the handover checker; optional existing model extractor                              | No real recognition accuracy, latency, voice quality, or provider availability was measured.                             |
| Acknowledgment      | A matching explanation alone is insufficient; the recipient must separately state an explicit confirmation phrase                                | This records stated agreement. It does not prove comprehension, identity, or completed physical work.                    |
| Changes and retries | Publication versions, monotonic item revisions, new physical-call generations, rejection of delayed answers, and idempotent turn processing      | Phone changes reopen the whole plan. Do not demonstrate browser selective confirmation as if it were phone behavior.     |
| Access and calling  | Per-session owner capability, operator token for live-call controls, explicit allowed numbers, call-request identity, and visible failure states | This is a bounded test channel, not a complete organizational identity, administration, or deployment system.            |
| No-key path         | Clearly labeled typed rehearsal using the same domain checks                                                                                     | Rehearsal is not telephone, microphone, or provider evidence.                                                            |

The intended live test scope is one to three short instructions, with complete explanations under twenty seconds. The audio implementation rejects an overlong utterance rather than accepting a partial fragment. Confirm that the item limit and prompts are enforced consistently in the finalized branch. The fallback parser remains bounded; unsupported wording can require another explanation.

## Verified evidence and pending gates

The table separates reviewer-observed checks, team-reported checks, and work still awaiting a suitable environment. Test totals can change while this branch is being completed; do not copy a checkpoint total into a final release claim.

| Gate                       | Current evidence                                                                                           | What it establishes                                                                                                                                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Independent service audit  | Reviewer observed **38/38 service tests passing** at the review checkpoint                                 | Multilingual supported paraphrases; wrong quantity/time/holds; explicit consent; retries; publication changes; revision rollback; disconnect/reconnect; delayed interpretation; persistence and owner access |
| TypeScript                 | Reviewer observed `npx tsc --noEmit` pass                                                                  | Static consistency of the then-current application, server, and tests                                                                                                                                        |
| Full local check           | Implementation lead reported a passing `npm run check` checkpoint                                          | Build and automated checks at that checkpoint; repeat and bind to the final commit                                                                                                                           |
| HTTP and provider tests    | Source inspected; implementation team reported passing local suites                                        | Access boundaries, outbound request idempotency, callback/media contracts, cancellation, and injected speech-provider behavior                                                                               |
| Existing text evaluation   | Reviewer reran identical domain source, runner, and cases in an isolated temporary directory               | Results below apply to this synthetic text corpus; repository evaluation output was not overwritten                                                                                                          |
| Final release verification | **PENDING: exact commit, Actions run, job conclusions, test totals, browser evidence, and Docker startup** | Required before giving a final delivery score or comparison placement                                                                                                                                        |
| Real Vobiz/Sarvam call     | **Not observed**                                                                                           | Still needed to establish telephone operation, original recognized words, audio pacing, interruption handling, and hangup on the presentation device                                                         |
| Target-worker use          | **Not observed**                                                                                           | Still needed to establish comprehension of the interaction, acceptable effort, and benefit over the team's existing handover                                                                                 |

The local environment did not provide usable browser/Docker execution for this review. The branch adds an Actions Docker job for no-key startup and a browser workflow. Their presence in YAML is not a passing result. Historical main-branch CI results are useful context but cannot validate new phone changes.

### Existing corpus result, independently rerun

The corpus contains 100 synthetic cases, including 97 labeled high-confidence cases. “High confidence” is the corpus author's labeling category, not a speech confidence score. The corpus was AI-authored and has partly informed earlier fixes; it is neither an untouched independent benchmark nor native-speaker ground truth.

| Measure                                        |         Observed count | Interpretation                                                                                       |
| ---------------------------------------------- | ---------------------: | ---------------------------------------------------------------------------------------------------- |
| False agreement on expected-nonagreement items |                 0 / 94 | No tested unsafe item became agreement in this corpus; this does not establish zero real-world error |
| False alarm on expected-agreement items        |  62 / 123, about 50.4% | Many acceptable statements still require clarification                                               |
| Strict case pass                               |                32 / 97 | All strict expectations satisfied in these cases                                                     |
| Lenient case pass                              |                50 / 97 | Includes the evaluator's allowed alternate outcomes                                                  |
| False alarms in the paraphrase slice           | 13 / 28 item judgments | Supported demonstration paraphrases do not establish general paraphrase coverage                     |
| Additional invariant checks                    |                21 / 21 | Checks defined by this corpus passed                                                                 |

The ordinary `npm run eval` attempt encountered an environment restriction on the `tsx` CLI IPC socket. The reviewer ran the same source and corpus with `node --import tsx` in a temporary copy so the runner could write its result without modifying the repository. No parser, corpus, or expected result was changed for this execution.

### Defect caught in the service review

After a correct explanation, `confirm handover?` initially produced acknowledgment because normalization removed the question mark. The reviewer reported it, the implementer added an explicit questioning-text guard, and regression cases for ASCII and full-width question marks passed. This is evidence that a particular defect was found and repaired, not that every conversational ambiguity is covered.

## Comparison method

Six public repositories were selected for relevance. Five self-identify as entries for Scaler × Wispr; that affiliation is supported by their own repository material. An organizer-confirmed submission or finalist list was not found. KaamSathi explicitly belongs to a different event and is a domain comparator only. This sample is not the complete field, and the review does not predict a winning probability.

Stars, repository size, and raw test counts are not ranking criteria. Source behavior, reproducibility, meaningful checks, and the limits of each claim matter. Competitor scores use inspected source, public CI where available, and reported evaluation artifacts; those projects were not all built and run locally. BolRelay received additional hands-on testing, which is a difference in evidence depth, not proof that competitors would fail equivalent tests.

The weights below were fixed before the new BolRelay branch was rated. They are analytical choices, **not official hackathon weights**.

| Rating            | Components, each scored out of ten                       | Weight |
| ----------------- | -------------------------------------------------------- | -----: |
| Product potential | Problem specificity                                      |    25% |
| Product potential | Necessity and suitability of voice                       |    25% |
| Product potential | Differentiation from available approaches                |    20% |
| Product potential | Plausibility of adoption with the required effort        |    15% |
| Product potential | Ability to measure useful outcomes                       |    15% |
| Delivery evidence | Implemented core workflow                                |    25% |
| Delivery evidence | Errors and consequential state changes handled correctly |    25% |
| Delivery evidence | Reproducibility and packaging                            |    20% |
| Delivery evidence | Quality of validation evidence                           |    20% |
| Delivery evidence | Clarity for a reviewer                                   |    10% |

The weighted mean produces each /10 rating. If a single review index is useful, use 40% potential plus 60% delivery, while retaining both component scores. Differences of a few tenths are close judgments, not measured competitive advantage. A README-only assertion supplies little delivery evidence; source plus meaningful tests supplies more; exact-revision CI improves reproducibility evidence. Live-provider and user evidence remain separate.

## Six pinned comparators

| Project and inspected revision                                                                                                      | Relationship                              | What is substantiated                                                                                                                  | Material limit                                                                                                                           | Potential /10 | Delivery /10 |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------: | -----------: |
| [ASHA-Voice](https://github.com/1919-14/ASHA-Voice/tree/61ad84293115c2dc64f7146fcdea6f61c30ed038), `61ad842`                        | Self-declared same event, Round 2         | Field-level uncertainty and targeted confirmation; current-revision CI includes backend, frontend, and no-key Docker startup           | Evaluation uses scripted utterances, injected errors, and simulated answers; inspected real Chrome transcript fixture is empty           |           7.8 |          7.8 |
| [MYNAH](https://github.com/Rishiii57/Wispr-hackathon/tree/6c4f1d0b3cd0374064b3641ce90a4e2f346812ad), `6c4f1d0`                      | Self-declared same event, Round 2         | Gujarati/Hindi/English reading tutor; substantial tutor/alignment logic; provider fallback; cached speech; synthetic replay evaluation | No child study observed; noisy replay has substantial false corrections; no public Actions runs observed                                 |           8.2 |          7.3 |
| [Bolo](https://github.com/Nah-I-d-hack/wispr-hackathon-2026/tree/de893a1fd7133fd07a85ff30cc7af21d0e8ea71a), `de893a1`               | Self-declared same event, healthcare      | Confirmed multilingual intake, safety rules, synthetic held-out model evaluation, and real telephony bridge code                       | No actual PSTN or clinical validation observed; no public Actions runs observed                                                          |           7.3 |          7.5 |
| [GallaVoice](https://github.com/U-Gaurav187/GullaVoice/tree/08d8c2868a3885ef212458a1dfc95182688587ed), `08d8c28`                    | Self-declared same event                  | Local ledger parser, staged confirmation, corrections, rate-card checking, and duplicate-commit guard; Compose exists                  | Rate-card differences can reflect genuine prices, not recognition errors; no real noisy-counter benchmark or public Actions run observed |           7.5 |          6.2 |
| [Kirana Voice Ledger](https://github.com/francisreubenr-rvu/kirana-ledger/tree/5468a601fc73c67cd9cec72eddf01df89ff524cc), `5468a60` | Self-declared same event, described as v0 | SQLite tools, offline parser, and current-revision passing CI                                                                          | No Compose file in inspected tree; tools execute before spoken acknowledgment; hardware and live Sarvam are disclosed as untested        |           7.3 |          6.0 |
| [KaamSathi](https://github.com/ByteNinjaSmit/kaamsathi-voice-guide/tree/2ee41b0946bbc627633dc6cfad852f5f54c5e256), `2ee41b0`        | Same domain, different event: TCS iON     | Worker teach-back, model meaning judgment, and supervisor confusion/retraining dashboard                                               | No automated suite/public CI observed; deterministic demo fallback; no target-worker validation observed                                 |           7.3 |          4.7 |

No observed Actions run means absent public CI evidence in this review, not a failed test suite. Kirana's packaging gap is a gap against the supplied Round 2 brief, not a declaration of disqualification or a claim about its final submission.

### Source links supporting the comparisons

- **ASHA-Voice:** [CI run](https://github.com/1919-14/ASHA-Voice/actions/runs/46288724917), [workflow](https://github.com/1919-14/ASHA-Voice/blob/61ad84293115c2dc64f7146fcdea6f61c30ed038/.github/workflows/ci.yml), [confidence implementation](https://github.com/1919-14/ASHA-Voice/blob/61ad84293115c2dc64f7146fcdea6f61c30ed038/backend/app/engine/confidence.py), [evaluation](https://github.com/1919-14/ASHA-Voice/blob/61ad84293115c2dc64f7146fcdea6f61c30ed038/docs/EVAL_RESULTS.md).
- **MYNAH:** [README](https://github.com/Rishiii57/Wispr-hackathon/blob/6c4f1d0b3cd0374064b3641ce90a4e2f346812ad/README.md), [tutor](https://github.com/Rishiii57/Wispr-hackathon/blob/6c4f1d0b3cd0374064b3641ce90a4e2f346812ad/backend/tutor.py), [speech adapters](https://github.com/Rishiii57/Wispr-hackathon/blob/6c4f1d0b3cd0374064b3641ce90a4e2f346812ad/backend/voice.py), [evaluation](https://github.com/Rishiii57/Wispr-hackathon/blob/6c4f1d0b3cd0374064b3641ce90a4e2f346812ad/eval/RESULTS.md).
- **Bolo:** [README](https://github.com/Nah-I-d-hack/wispr-hackathon-2026/blob/de893a1fd7133fd07a85ff30cc7af21d0e8ea71a/README.md), [telephone bridge](https://github.com/Nah-I-d-hack/wispr-hackathon-2026/blob/de893a1fd7133fd07a85ff30cc7af21d0e8ea71a/voice/phone.py), [agent](https://github.com/Nah-I-d-hack/wispr-hackathon-2026/blob/de893a1fd7133fd07a85ff30cc7af21d0e8ea71a/agent/core.py), [evaluation](https://github.com/Nah-I-d-hack/wispr-hackathon-2026/blob/de893a1fd7133fd07a85ff30cc7af21d0e8ea71a/eval/agent/RESULTS.md).
- **GallaVoice:** [README](https://github.com/U-Gaurav187/GullaVoice/blob/08d8c2868a3885ef212458a1dfc95182688587ed/README.md), [commit/correction flow](https://github.com/U-Gaurav187/GullaVoice/blob/08d8c2868a3885ef212458a1dfc95182688587ed/src/App.jsx), [price sanity logic](https://github.com/U-Gaurav187/GullaVoice/blob/08d8c2868a3885ef212458a1dfc95182688587ed/src/utils/rateCardSanity.js), [tests](https://github.com/U-Gaurav187/GullaVoice/blob/08d8c2868a3885ef212458a1dfc95182688587ed/tests/ledger.test.js).
- **Kirana Voice Ledger:** [README](https://github.com/francisreubenr-rvu/kirana-ledger/blob/5468a601fc73c67cd9cec72eddf01df89ff524cc/README.md), [CI run](https://github.com/francisreubenr-rvu/kirana-ledger/actions/runs/44252314703), [workflow](https://github.com/francisreubenr-rvu/kirana-ledger/blob/5468a601fc73c67cd9cec72eddf01df89ff524cc/.github/workflows/ci.yml), [execution order](https://github.com/francisreubenr-rvu/kirana-ledger/blob/5468a601fc73c67cd9cec72eddf01df89ff524cc/server/agent.py).
- **KaamSathi:** [README](https://github.com/ByteNinjaSmit/kaamsathi-voice-guide/blob/2ee41b0946bbc627633dc6cfad852f5f54c5e256/README.md), [model endpoint](https://github.com/ByteNinjaSmit/kaamsathi-voice-guide/blob/2ee41b0946bbc627633dc6cfad852f5f54c5e256/kaamsathi/server.js), [fallback](https://github.com/ByteNinjaSmit/kaamsathi-voice-guide/blob/2ee41b0946bbc627633dc6cfad852f5f54c5e256/kaamsathi/public/js/mock.js).

### Rating inputs

Values below follow the component order in the rubric. The decimal totals are arithmetic on editorial ratings, not measurements from the hackathon.

| Project             | Potential components | Delivery components |
| ------------------- | -------------------- | ------------------- |
| ASHA-Voice          | 8.5, 8.5, 7, 6.5, 8  | 8, 8, 9, 6, 8       |
| MYNAH               | 8.5, 9.5, 7, 7, 8    | 8, 7, 7, 6.5, 8     |
| Bolo                | 8, 8, 6.5, 5.5, 8    | 8, 7.5, 7, 7, 8     |
| GallaVoice          | 8, 8, 6, 7, 8        | 7, 6, 6.5, 4.5, 7   |
| Kirana Voice Ledger | 8, 8, 5, 7, 8        | 7, 5.5, 5, 5.5, 8   |
| KaamSathi           | 8, 8.5, 6, 5.5, 7.5  | 5.5, 4, 6, 2, 7     |

## BolRelay's provisional rating

**Product potential: 7.9/10.** Component ratings are `8.5, 8.5, 7.5, 6, 8.5`. A narrow costly-mistake scenario is clear; voice suits the recipient's work; consequences and stale acknowledgments can be demonstrated and measured. Teach-back and telephony have direct prior art. Repeated full-plan explanation, false alarms, and unmeasured worker acceptance reduce adoption confidence.

**Delivery estimate before final CI: 7.5/10, provisional and unplaced.** Component ratings are `8, 8, 7, 6.5, 8`. Source and focused tests support a substantial implementation. Final reproducibility, browser rendering, and Docker execution are pending; live speech and user benefit remain unobserved. Do not promote this estimate to a final ranking just because a large test total is available.

After final CI, reassess reproducibility using its actual job results and inspect the browser evidence. Do not automatically raise voice reliability, user validation, novelty, or adoption ratings: Docker and browser checks cannot establish those properties. A real telephone test can substantiate channel delivery, but a single successful self-call still cannot demonstrate worker benefit or a population success rate.

Within the inspected sample, ASHA provides the strongest current packaging/CI benchmark, MYNAH the strongest voice necessity, Bolo a serious transport and evaluation benchmark, and KaamSathi the most direct warning against an overly broad novelty claim. BolRelay's final placement is deliberately withheld until its new branch has comparable release evidence.

## Highest-impact remaining work

1. **Complete the exact-revision gates.** Record final commit, green jobs, no-key Compose behavior, browser failures if any, and inspected screenshots. Fix concrete failures rather than increasing the number of tests for its own sake.
2. **Exercise one authentic phone workflow.** With an authorized test participant, use the real service number and actual speech providers. Demonstrate one wrong quantity/time/hold, a corrected explanation, explicit acknowledgment, and a changed publication that cannot inherit the old answer. Retain original recognized words and measured elapsed times. Describe failures as failures.
3. **Measure clarification burden.** Ask a target worker to complete a short exception handover without coaching. Compare the ordinary handover with BolRelay on the same task, including time and false alarms. The current synthetic false-alarm result is a reason to measure this, not a reason to hide it or loosen acceptance checks just before submission.
4. **Keep the claim narrow.** Present a versioned handover checker reachable by phone. Avoid claiming general multilingual understanding, proof of human comprehension, automatic dispatch, tamper-proof operational evidence, or a complete synchronized team platform.

The next useful product improvement is the one demonstrated by those observations. More providers, a generic receptionist flow, or additional dashboards would not resolve the current uncertainty about whether the recipient can complete the handover accurately and comfortably.
