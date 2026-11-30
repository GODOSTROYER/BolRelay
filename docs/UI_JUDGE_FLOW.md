# The first judge interaction

The interface should explain one concrete mistake, show its evidence, and offer the next valid action before asking a new visitor to configure a phone service. This is an interface improvement to the existing BolRelay domain engine. It does not add a new interpretation or approval mechanism.

## What the initial screen explains

The default synthetic example has already checked this receiver statement:

> I will send all ten parcels after 3 PM.

The instructions dispatch eight Nagpur parcels after 3 PM and hold two Joshi parcels until their address is confirmed. The board shows the eight-parcel instruction as matching, and both held parcels as needing clarification. No item is confirmed initially.

The opening guide identifies the example as **Interactive example · no call**. It puts the mismatch and the correction action in the initial viewport. The comparison now precedes the editor when reviewing an incoming reply, so the visitor sees the current issue before entering another answer. The action board remains alongside it on desktop; narrow screens stack the content.

The stronger “two parcels should stay” wording is shown only for the intact original example with its exact mistaken reply. After the instructions change, the guide uses the current state and removes the original corrected-reply shortcut. It does not present an obsolete sample response as a correction to a changed plan.

## Suggested demonstration

This is a proposed presentation sequence, not a measured user-completion time.

1. **Point out the mistake.** Eight parcels should go, two should stay. Read the source and receiver quotations in the comparison.
2. **Choose Try corrected reply.** The real editor receives a clearly labelled sample reply. Existing discrepancies and confirmations do not change yet.
3. **Choose Check read-back.** The actual domain check runs. A matching reply still needs confirmation.
4. **Review & confirm.** Review the item states, then explicitly choose Confirm handover. The completed state refers to the handover, not physical dispatch.
5. **Try an instruction change.** Open the existing J1 change review and confirm its prerequisite in the synthetic scenario. J1 needs a new check; J2 remains held and retains its valid confirmation.
6. **Explain J1’s new action and confirm it.** The original targeted-reply flow remains in place. The Activity view records the transitions.

For language coverage, load the **Hindi → Marathi** example from navigation. The source and reply retain their original languages. The example guide has English, Hindi and Marathi copy, while the main navigation and phone operator controls remain predominantly English.

## Phone workspace

Choose **Phone handover** to open the Vobiz workflow. Its setup order is:

1. Review the current instructions and explicitly approve publishing them.
2. Choose typed rehearsal or live calling.
3. Start/share the plan using the existing explicit action.

The phone workspace shows Vobiz as the telephone transport and the currently configured speech provider separately. `BOLRELAY_PHONE_SPEECH_PROVIDER=sarvam` selects Sarvam; `gnani` selects Gnani. The flag and both key placeholders are together in `.env.example`, with usage comments. Keys belong only in the server environment.

“Server configured” means configuration is present. It is not a claim that the provider was contacted successfully. The connected badge is reserved for an actual connected session status. Provider labels describe current configuration; they do not retroactively label earlier transcript turns.

During a session, the interface prioritizes the real status, the next action, the current prompt, the latest original worker reply, and the checked instruction results. The full transcript remains available in an expandable section. Applying a phone result to the browser board remains an explicit, guarded action.

The phone controller remains mounted while the operator changes channel or views Activity, preserving its session and status polling. Browser recording and speech playback stop when leaving the board, while the typed draft is retained. Opening a channel does not create a session or dial a number.

Phone publication still restarts the **whole-plan** phone check. The browser’s selective revision demonstration does not imply selective phone revalidation.

## Lessons from Vakya

The reference audit used `GODOSTROYER/Vakya` at commit `6ced56aa9179d7acecd3c15045ef23f509c7814b`, and inspected its publicly rendered home, desk and Try a call screens.

| Reference                                            | Useful pattern                                   | BolRelay change                                                 |
| ---------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------- |
| `frontend/src/components/site/Hero.tsx`              | One plain promise and one clear next action      | Compact product purpose and example correction action           |
| `frontend/src/app/(app)/desk/page.tsx`               | Immediate state and attention before setup       | Current discrepancy before phone configuration                  |
| `frontend/src/components/live/LiveCall.tsx`          | Conversation beside its changing outcome         | Source/read-back comparison beside the action board             |
| `frontend/src/components/verify/BookingTimeline.tsx` | Evidence explained through understandable stages | Instructions → Check read-back → Confirm                        |
| `frontend/src/components/ReadonlyBanner.tsx`         | Disclose the operating mode                      | Visible synthetic example, rehearsal and live-call distinctions |

No Vakya assets, clinic dashboard, booking claims or signed-proof claims were copied. The retained foundation is BolRelay’s instruction revisions, comparisons, guarded confirmations, storage handling and phone-session service.

## Visual specification

A generated desktop/mobile concept informed the implementation before coding. Its key decisions were:

- Warm near-white canvas, white working surfaces, dark charcoal navigation and a restrained orange primary action.
- Compact 30-pixel desktop page title, 21-pixel purpose/guide headings and readable supporting copy.
- Distinct Handover board and Phone handover channel controls.
- A labelled example guide directly above the current comparison.
- Comparison and action board together on desktop; single-column order on mobile.
- Written status labels alongside color, with a separate confirmation action.

The implementation intentionally keeps the exact stored source quotations instead of the concept’s shortened example wording. It retains the existing participant tabs, browser-recording disclosure, guided recipient view, per-item controls and stale-state warnings. Phone-specific setup uses the same visual tokens but keeps its existing review, access-token and consent requirements.

On a narrow example screen, the concrete mistake takes the place of the repeated general introduction, leaving more room for the actual quotations. In the guided recipient view, opening a short readable plan keeps that plan and its next action visible together when they fit on one screen; longer plans retain their natural reading position.

The generated concept is design guidance, not evidence that a functional application or real call has been executed.

## Verification

`npm run check` covers TypeScript, domain/server tests and the production build. `npm run test:production` checks the production HTTP application without external calls. The existing CI Chromium suite exercises the UI and captures screenshots in its `browser-verification-evidence` artifact.

`e2e/judge-experience.spec.ts` adds two behavior-focused checks:

- The initial example and its correction action are entirely inside the viewport at 390×844 and 1440×900, are not obscured, and do not overflow horizontally.
- The correction shortcut only fills a real draft; channel switching preserves it; checking and confirming are separate; confirmed state survives reload; no mutating phone requests occur.

The phone E2Es explicitly enter the separate phone workspace and cover both configured speech-provider labels using mocked live responses. Existing phone consent, access-token, original-transcript, stale-plan and no-automatic-call assertions remain in place.

Fresh CI screenshots, including 1536×1024 desktop and 390×844/320×740 narrow layouts, are the final visual review material. Actual Vobiz calls and Sarvam/Gnani recognition/synthesis still require a separate configured live test. This UI work does not establish real-call latency, speech accuracy, user comprehension speed or a probability of winning a hackathon.
