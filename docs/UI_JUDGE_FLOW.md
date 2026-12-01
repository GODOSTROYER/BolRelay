# The first judge interaction

Vakya should make one concrete misunderstanding visible, expose its original evidence, and make the next valid action easy to find. This redesign uses the existing comparison and confirmation engine. It adds a presentation model, not another interpretation or approval mechanism.

## Read the product before reading an explanation

The default synthetic example has already checked this receiver statement:

> I will send all ten parcels after 3 PM.

The approved plan dispatches eight Nagpur parcels after 3 PM and holds two Joshi parcels until their address is confirmed. A charcoal comparison workbench shows the approved plan and checked reply in two visual lanes:

| Approved plan                        | Last checked reply                 |
| ------------------------------------ | ---------------------------------- |
| 8 parcels · Dispatch · After 3 PM    | 10 parcels · Dispatch · After 3 PM |
| 2 parcels · Hold · Address confirmed | The held items need clarification  |

Quantity labels carry the meaning; parcel glyphs reinforce bounded, known quantities on wider screens. At phone widths the exact numerals remain prominent while the space is used for more readable labels and complete conditions. The result is not a claim that any parcel has physically moved. The action board shows the eight-parcel instruction as matching and both held items as needing clarification. All confirmations start pending.

The reply composer follows the workbench. **Fill corrected example** fills the actual editor; a **Draft not checked** indicator distinguishes that edited draft from the last checked result. The two-lane diagram changes only after the real check runs. **Original words** opens the exact source/read-back evidence, available recordings, and clarification detail. The visible **Fix reply** controls remain available without opening the evidence. The separate **Change plan: dispatch** action explicitly changes the approved instruction.

The example is labelled **Example · no call**, with a separate visible synthetic-data disclosure. The fixture-specific correction shortcut is available only while the original plan is intact. It disappears after a relevant instruction change, preventing an old sample response from being offered as the correction to a revised plan.

## Suggested demonstration

This is a presentation sequence, not a measured user-completion time.

1. **Point out the visual difference.** The approved plan has eight dispatched and two held parcels. The checked reply includes all ten in dispatch.
2. **Open Original words.** Show the exact instruction and the receiver's actual statement. Close the disclosure to return to the compact working view.
3. **Choose Fill corrected example.** The real editor receives a clearly labelled sample reply. The checked diagram, discrepancies, and confirmations stay unchanged.
4. **Choose Check read-back.** The domain check runs; the diagram now shows the matching dispatch/hold groups. Confirmation is still pending.
5. **Choose Confirm handover.** Review the actual item states and explicitly confirm. This records a confirmed handover, not completed dispatch.
6. **Try an instruction change.** Open the J1 change review and acknowledge its prerequisite in the synthetic scenario. J1 needs a new check; J2 stays held and retains its valid confirmation.
7. **Explain J1's new action and confirm it.** The targeted-reply flow remains available. Activity records the transitions.

For language coverage, load **Hindi → Marathi example** from navigation. The source and read-back remain in their original languages. Visual labels and example actions support English, Hindi, and Marathi; main navigation and phone operator controls remain predominantly English.

## Why the diagram is safe to read

The engine can store one multi-item claim under several item read-backs. Its quantity is a total across that claim's item IDs. A renderer that adds those repeated quantities would falsely show the ten-parcel reply as thirty parcels.

The presentation model deduplicates shared claims. It only draws an aggregate quantity where the current active group is unambiguous. Partial repairs, different utterances, mixed units, missing fields, uncertain values, and stale revisions retain their explicit distinctions. When a shared quantity cannot be allocated truthfully, the view labels it as shared rather than assigning invented per-item counts. It never substitutes an expected quantity for one the receiver did not state. Every plan, including the initial example, shows group names directly in both lanes. Screens at 340px and below use full-width lanes to preserve readable names and facts.

| State               | Meaning on screen                                           |
| ------------------- | ----------------------------------------------------------- |
| No checked reply    | Waiting; no invented zero quantities or red mismatch claim  |
| Edited draft        | Draft not checked; previous checked result remains visible  |
| Missing field       | Not stated, rather than an inferred value                   |
| Uncertain field     | Unclear; no definite quantity graphic for that field        |
| Mismatch            | The actual differing items/facts need clarification         |
| Matching reply      | Matches; explicit confirmation remains necessary            |
| Confirmed           | Confirmation for the current instruction revision           |
| Revised instruction | Previous reply visibly stale; affected confirmation reopens |

The browser's selective revision behavior is unchanged. Publishing a revised phone plan still restarts the whole-plan phone check.

## Phone workspace

Choose **Phone** to open the Vobiz workflow:

1. Review the current instructions and explicitly approve publishing them.
2. Choose typed rehearsal or live calling.
3. Start/share the plan using the existing explicit action.

The phone workspace identifies Vobiz as the telephone transport and shows the currently configured speech provider separately. `VAKYA_PHONE_SPEECH_PROVIDER=sarvam` selects Sarvam; `gnani` selects Gnani. The flag and both key placeholders are together in `.env.example`, with usage comments. Keys are server-only.

**Server configured** means configuration is present; it is not a successful connectivity test. **Connected** requires the actual connected session status. Current configuration labels do not retroactively identify earlier transcript turns.

During a session, the interface places the current prompt, latest original receiver reply, and next action together. A published-plan rail holds the actual item checks and their explicit application action on desktop; it becomes a review disclosure on mobile. Review, Explain, and Apply indicate real workflow stages. Provider details and original conversation history are expandable. Applying a phone result to the browser board remains an explicit, guarded action; an unconfirmed check can still be applied with confirmation pending.

The phone controller remains mounted when switching channel or opening Activity, preserving session state and polling. Leaving the board stops browser recording and playback while retaining the typed draft. Opening a channel does not create a session or dial a number.

## Reference decisions

### The Vakya clinic-booking agent (GODOSTROYER/Vakya)

The audit used `GODOSTROYER/Vakya`, a separate clinic-booking phone agent by the same owner, at `6ced56aa9179d7acecd3c15045ef23f509c7814b` and inspected its rendered home, desk, and Try a call screens.

| Reference                                            | Useful pattern              | Use in this app                                            |
| ---------------------------------------------------- | --------------------------- | ---------------------------------------------------------- |
| `frontend/src/components/site/Hero.tsx`              | One clear next action       | The actual reply and Check control are easy to find        |
| `frontend/src/app/(app)/desk/page.tsx`               | Current state before setup  | Comparison opens before phone configuration                |
| `frontend/src/components/live/LiveCall.tsx`          | Conversation beside outcome | Checked reply beside approved facts and item results       |
| `frontend/src/components/verify/BookingTimeline.tsx` | Traceable evidence          | Exact original words, revisions, and explicit confirmation |
| `frontend/src/components/ReadonlyBanner.tsx`         | Disclose operating mode     | Visible example, rehearsal, and live-call distinctions     |

That redesign copied no assets, clinic dashboard, booking claims, or signed-proof claims from the Vakya clinic-booking agent (GODOSTROYER/Vakya). The later logo reused that project's mark geometry (voice bars forming a V, plus a danda), recoloured to this app's palette. This app's domain engine, revision safeguards, storage handling, and phone service remain the foundation.

### Requested design references

The original public guidance was read as reference material. No external skill installer or repository script was executed.

| Reference                                                                                                                                  | Applied decision                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| [Emil Kowalski: Animate](https://github.com/emilkowalski/skills/blob/main/skills/animate/SKILL.md)                                         | Short, purposeful UI transitions; explicit properties; reduced motion; no decorative motion of operational data |
| [Astra Frontend Design](https://github.com/Enixes/astra-frontend-design/blob/main/SKILL.md), product UI/redesign/motion/quality references | Functional states and existing contracts first; calm operational layout; inspect real rendered results          |
| [Impeccable](https://github.com/pbakaus/impeccable/blob/main/plugin/skills/impeccable/SKILL.md), Operate and Distill references            | Remove repeated explanations and nested containers; reveal detailed evidence on demand                          |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill/blob/main/skills/taste-skill/SKILL.md)                                               | Distinct, coherent composition with real product data and consistent edges/spacing                              |
| [TypeUI Astra](https://www.typeui.sh/design-skills/astra), public design overview                                                          | A restrained dark focal surface and readable contrast, adapted to the existing warm brand                       |

TypeUI's public overview was accessible; its full gated skill download was not used. The warm-neutral/charcoal/orange palette is deliberate. A full violet theme and marketing hero animation would add visual change without improving this operational task.

## Visual specification and concept fidelity

### Product research informing the refinement

Official guidance and publisher screenshots were inspected, including the actual app portions of store artwork. These are transferable principles rather than copied screens or claims about every live app version.

| Primary reference                                                                                                                                                                                                | Learning applied in Vakya                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [Apple typography](https://developer.apple.com/design/human-interface-guidelines/typography) and [motion](https://developer.apple.com/design/human-interface-guidelines/motion)                                  | A deliberate type hierarchy, readable small text, short purposeful feedback, and reduced-motion support.                 |
| [CRED brand](https://newsroom.cred.club/brand/), [publisher screenshots](https://play.google.com/store/apps/details?id=com.dreamplug.androidapp), and [NeoPOP](https://github.com/CRED-CLUB/neopop-web)          | Strong quantities, tactile primary actions, and a close relationship between a decision and the button that acts on it.  |
| [Hinge brand resources](https://hinge.co/brand-resources), [publisher screenshots](https://play.google.com/store/apps/details?id=co.hinge.app), and [Prompt Feedback](https://hinge.co/newsroom/prompt-feedback) | Warm neutral surfaces, distinct typographic roles, concise icon-and-fact rows, and guidance beside a person's own words. |
| [Linear's interface refresh](https://linear.app/now/behind-the-latest-design-refresh)                                                                                                                            | Quieter navigation, fewer competing separators, and stronger emphasis on the current task.                               |

The bundled font is **Manrope Variable**, with **Noto Sans Devanagari Variable** providing Hindi and Marathi glyphs. Both are installed through Fontsource and served with the application, without a Google Fonts network request. Fonts and original licenses remain in the package dependency chain. Main titles use a stronger weight and tighter tracking; body text remains regular, with uncompressed tracking for Devanagari headings. Item counts are tabular numbers. The palette uses warm ivory, charcoal, burnt orange, and state-specific amber or sage. Main surfaces use 18–20px corners; controls use 10–12px corners. Brief 100–160ms state feedback respects reduced motion.

The refinement also gives participant tabs full keyboard navigation and focus restoration, marks translated regions with their language, keeps clarification questions beside the reply in either view, and places status notifications in the document flow. The change dialog previews Hold → Dispatch and the reopened explanation requirement. Activity displays the fields that actually changed, including quantity and time, while retaining original source transcripts.

A desktop/mobile concept was generated and inspected before implementation. The functional implementation follows these decisions:

- Warm ivory canvas, charcoal navigation, white controls, and one charcoal comparison workbench.
- Compact header and Board/Phone controls; remove the general introduction and full-board stepper.
- Approved/checked lanes with quantities, actions, and attached time/prerequisite facts.
- Exact quotations in a native disclosure, with visible clarification controls.
- Reply composer immediately after the visual result; Check is the primary action.
- A compact instruction board alongside the workbench on desktop and below it on mobile.
- Status icons and text accompany color. Match and confirmation are separate states.
- Hover and state transitions are brief; reduced motion retains immediate feedback. No moving parcel simulation, fake live waveform, or page-load choreography.

The generated concept is design guidance, not execution evidence. The implementation keeps real participant switching, recording/privacy information, source provenance, custom-plan states, and per-item edit/release controls even where the concept abbreviated them. It does not add nonfunctional navigation from the concept image.

The guided recipient view remains available. Opening a short readable plan keeps it and its next action visible together when they fit; long plans retain their natural reading position. Keyboard-aware scrolling reserves the actual action bar so it does not cover the answer field.

## Verification

`npm run check` runs TypeScript, domain/server/presentation-model tests, and the production build. `npm run test:production` checks the production HTTP application without external calls. CI Chromium exercises the real UI and saves screenshots in its `browser-verification-evidence` artifact.

The two judge-experience tests verify:

- Actual visible approved **8 dispatch + 2 hold** and checked **10 dispatch** data; diagram and correction action in the initial 390×844 and 1440×900 viewports; editor and Check visible without scrolling in both sizes; no horizontal overflow; exact original words reachable through their disclosure.
- Reduced-motion correction flow: prefill only changes the draft, channel switching preserves it, actual Check updates the visual groups, confirmation stays explicit, state survives reload, and no mutating phone requests occur.

Presentation-model tests cover duplicate shared claims, mixed units, missing/uncertain fields, targeted repairs, stale revisions, and confirmation distinctions. Cross-language browser coverage preserves exact Hindi source and Marathi reply checks. Phone tests cover both configured Sarvam/Gnani labels using mocked live responses, plus existing consent, access-token, original-transcript, stale-plan, and no-automatic-call requirements.

Final visual acceptance uses actual CI screenshots at desktop and narrow mobile sizes. Actual Vobiz calls and Sarvam/Gnani speech quality require a separate configured live test. This work does not establish real-call latency, recognition accuracy, judge comprehension speed, or a percentage chance of winning.
