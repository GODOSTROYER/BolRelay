# Vakya with Vobiz: comparative assessment

**Status: implementation and automated release checks verified; live operation unverified.** Prepared for `codex/vobiz-handover-test-2026-11-30` on 30 November 2026 IST. The implementation revision is [`b1decbc83bafa0b95ea15b3ae6d51b189e544a68`](https://github.com/GODOSTROYER/vakya-hackathon/commit/b1decbc83bafa0b95ea15b3ae6d51b189e544a68). Its [Actions run](https://github.com/GODOSTROYER/vakya-hackathon/actions/runs/46311058036) completed successfully. This assessment update changes documentation only.

**Later branch update:** Gnani is now available alongside Sarvam through `VAKYA_PHONE_SPEECH_PROVIDER`; see [setup and testing](VOBIZ_TESTING.md). The scores and counts below remain an assessment of the pinned implementation above. The additional provider does not establish live speech performance or change the ranking. See [PR #3](https://github.com/GODOSTROYER/vakya-hackathon/pull/3) for current revision checks.

This review was performed by a separate reviewer within the implementation team. The reviewer inspected the competing repositories, wrote adversarial service tests, and reported a confirmation defect for the implementer to fix. This is not an external certification or an organizer assessment.

## Assessment

Vakya has a credible, specific product proposition: compare a recipient's independently stated next actions with a reviewed handover, expose consequential differences, and bind acknowledgment to the current instruction version. Vobiz adds a telephone channel to that workflow. It does not by itself create a new product category.

The strongest distinction in this sample is the combination of quantity/time/hold comparison, original transcript evidence, explicit acknowledgment, and rejection of stale answers after instructions change. The browser domain also preserves unaffected confirmations when a particular item changes. **The phone channel currently reopens the entire published plan after a change.** These are different behaviors and must be presented separately.

The branch has substantial implementation and automated evidence, including exact-revision browser and Docker checks. It has no observed real PSTN call, real speech-provider round trip, or target-worker evaluation in this review. The delivery score below reflects that boundary. Green CI does not establish those live outcomes.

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

The intended live test scope is one to three short instructions, with complete explanations under twenty seconds. The item limit is enforced in both the control panel and server; the introduction is capped at 2,400 characters. The audio implementation rejects an overlong utterance rather than accepting a partial fragment. These bounds do not guarantee that every permitted plan is easy to explain within twenty seconds. The fallback parser remains bounded; unsupported wording can require another explanation.

## Verified evidence and remaining live checks

The implementation lead inspected the completed Actions jobs and browser artifact. The exact implementation commit is recorded above; the PR test-merge commit `c4858c540eeb5f2e1cb64f456df1b56be006dba0` has the same Git tree as that implementation commit. Results are bound to this revision, not inferred from historical main-branch runs.

| Gate                      | Current evidence                                                                                                                   | What it establishes                                                                                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Independent service audit | Separate reviewer wrote adversarial tests; the final service file has **45 passing tests**, included in CI                         | Supported paraphrases; wrong quantity/time/holds; explicit acknowledgment; retries; publication changes; revision rollback; reconnect; delayed interpretation; persistence and owner access |
| Full automated check      | **1,182 tests passed across 38 files**, TypeScript passed, production build passed, locally and in CI                              | Existing and new automated behavior at the inspected revision; 95 tests were added by this branch                                                                                           |
| HTTP and provider tests   | Included in the passing CI suite; provider responses are fixtures                                                                  | Access boundaries, outbound request idempotency, callback/media contracts, cancellation, and injected speech-provider behavior                                                              |
| Browser checks            | **67/67 Chromium scenarios passed**, including five new phone scenarios; mobile artifact visually inspected                        | Rehearsal, reload/publishing, guarded result application, mocked live controls, and readable mobile layout; no real phone or speech provider used                                           |
| Production HTTP smoke     | Passed with provider credentials disabled                                                                                          | Built server starts and serves its keyless routes without external model or telephone calls                                                                                                 |
| Docker startup            | The Actions Docker job built and started Compose **without `.env`**, then checked the homepage, health and phone capabilities      | The keyless entry point is reproducible in the tested CI environment                                                                                                                        |
| Existing text evaluation  | Reviewer reran identical domain source, runner, and cases in an isolated temporary directory                                       | Results below apply to this synthetic text corpus; repository evaluation output was not overwritten                                                                                         |
| Exact-revision CI         | [Run 46311058036](https://github.com/GODOSTROYER/vakya-hackathon/actions/runs/46311058036): `verify` and `docker` both **success** | Automated release gates passed for the implementation tree; this does not certify live provider compatibility                                                                               |
| Real Vobiz/Sarvam call    | **Not observed**                                                                                                                   | Still needed to establish telephone operation, original recognized words, audio pacing, interruption handling, and hangup on the presentation device                                        |
| Target-worker use         | **Not observed**                                                                                                                   | Still needed to establish comprehension of the interaction, acceptable effort, and benefit over the team's existing handover                                                                |

The local environment did not provide usable browser/Docker execution. Those gates were subsequently executed successfully in Actions, and the implementation lead inspected the captured [mobile browser artifact](https://github.com/GODOSTROYER/vakya-hackathon/actions/runs/46311058036/artifacts/15330177137). This resolves the packaging/browser evidence gap, while leaving real carrier, speech, and worker outcomes open.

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

Stars, repository size, and raw test counts are not ranking criteria. Source behavior, reproducibility, meaningful checks, and the limits of each claim matter. Competitor scores use inspected source, public CI where available, and reported evaluation artifacts; those projects were not all built and run locally. Vakya received additional hands-on testing, which is a difference in evidence depth, not proof that competitors would fail equivalent tests.

The weights below were fixed before the new Vakya branch was rated. They are analytical choices, **not official hackathon weights**.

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

## Vakya's rating and sampled placement

**Product potential: 7.9/10.** Component ratings are `8.5, 8.5, 7.5, 6, 8.5`. A narrow costly-mistake scenario is clear; voice suits the recipient's work; consequences and stale acknowledgments can be demonstrated and measured. Teach-back and telephony have direct prior art. Repeated full-plan explanation, false alarms, and unmeasured worker acceptance reduce adoption confidence.

**Delivery evidence: 7.9/10.** Component ratings are `8, 8, 9, 6.5, 8`. Relative to the pre-CI estimate of 7.5, only reproducibility changed, from 7 to 9, based on actual browser, production, and Docker results at the implementation revision. Validation quality remains 6.5 because speech-provider and target-worker evidence are missing. The score did not rise because of the raw number of tests.

**Single review index: 7.9/10** (unrounded arithmetic: 7.91). Under these chosen weights Vakya is numerically first among the seven inspected projects, narrowly ahead of ASHA-Voice at 7.81. A difference of 0.10 is too small to claim a decisive lead. The practical assessment is a close leading group with ASHA, with MYNAH stronger on voice necessity. This is a ranking of the inspected sample under this rubric, not the whole event, an organizer ranking, or a probability of winning.

| Numerical position in this sample | Project                     | Product potential /10 | Delivery evidence /10 | Review index /10 |
| --------------------------------: | --------------------------- | --------------------: | --------------------: | ---------------: |
|                                 1 | Vakya + Vobiz               |                   7.9 |                   7.9 |              7.9 |
|                                 2 | ASHA-Voice                  |                   7.8 |                   7.8 |              7.8 |
|                                 3 | MYNAH                       |                   8.2 |                   7.3 |              7.6 |
|                                 4 | Bolo                        |                   7.3 |                   7.5 |              7.4 |
|                                 5 | GallaVoice                  |                   7.5 |                   6.2 |              6.7 |
|                                 6 | Kirana Voice Ledger         |                   7.3 |                   6.0 |              6.5 |
|                    Reference only | KaamSathi (different event) |                   7.3 |                   4.7 |              5.7 |

Indices use unrounded component totals before rounding to one decimal. The same-event comparison contains six self-declared entries including Vakya; KaamSathi is a seventh, domain-only reference. Competitors can change after the pinned revisions. None were subjected to the same complete local test campaign as Vakya, so unseen strengths or defects remain possible.

Within the inspected sample, ASHA provides a strong packaging/CI benchmark, MYNAH the strongest voice necessity, Bolo a serious transport and evaluation benchmark, and KaamSathi the most direct warning against an overly broad novelty claim. A real telephone test can substantiate channel delivery, but one successful self-call still cannot demonstrate worker benefit or a population success rate. CI has not raised the novelty, adoption, or voice-reliability assessment.

## Highest-impact remaining work

1. **Exercise one authentic phone workflow.** With an authorized test participant, use the real service number and actual speech providers. Demonstrate one wrong quantity/time/hold, a corrected explanation, explicit acknowledgment, and a changed publication that cannot inherit the old answer. Retain original recognized words and measured elapsed times. Describe failures as failures.
2. **Measure clarification burden.** Ask a target worker to complete a short exception handover without coaching. Compare the ordinary handover with Vakya on the same task, including time and false alarms. The current synthetic false-alarm result is a reason to measure this, not a reason to hide it or loosen acceptance checks just before submission.
3. **Keep the claim narrow.** Present a versioned handover checker reachable by phone. Avoid claiming general multilingual understanding, proof of human comprehension, automatic dispatch, tamper-proof operational evidence, or a complete synchronized team platform.

The next useful product improvement is the one demonstrated by those observations. More providers, a generic receptionist flow, or additional dashboards would not resolve the current uncertainty about whether the recipient can complete the handover accurately and comfortably.
