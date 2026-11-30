import { useId } from 'react';
import { DEMO_TRANSCRIPTS } from '../domain/fixtures';
import type { HandoverItem, HandoverState, ItemComparison, Language } from '../domain/types';

interface DemoGuideProps {
  state: HandoverState;
  comparisons: ItemComparison[];
  language: Language;
  busy: boolean;
  onCorrectedReply: () => void;
  onReviewDifference: () => void;
  onReviewConfirmation: () => void;
  onTryChange: (item: HandoverItem) => void;
}

const COPY = {
  'en-IN': {
    label: 'Interactive example · no call',
    mistakenTitle: 'Two parcels should stay. The checked reply sends all ten.',
    mistakenHelp:
      '8 parcels to dispatch. 2 on hold. Inspect the difference, then try a correction.',
    checkTitle: 'Check the reply before confirming.',
    checkHelp: 'Compare the receiver’s words with the current instructions.',
    correctedReply: 'Try corrected reply',
    correctedHelp: 'This fills the reply box. Review it, then check the read-back.',
    reviewDifference: 'Review the difference',
    matchedTitle: 'The reply matches. Confirmation is next.',
    matchedHelp: 'Review the matching instructions and confirm the handover.',
    reviewConfirmation: 'Review & confirm',
    completeTitle: 'Confirmed for the current instructions.',
    completeHelp: 'This confirms the handover. It does not mark the physical work as completed.',
    tryChange: 'Try an instruction change',
    changedTitle: 'The instructions changed. Check the new plan.',
    changedHelp: 'Review the changed instruction and check a new reply for it.',
    reviewCurrent: 'Review the current difference',
  },
  'hi-IN': {
    label: 'खुद आज़माएँ · कोई कॉल नहीं',
    mistakenTitle: 'दो पार्सल रोकने हैं। जाँचे गए जवाब में सभी दस भेजने की बात है।',
    mistakenHelp: '8 पार्सल भेजने हैं। 2 रोकने हैं। पहले अंतर देखें, फिर जवाब सुधारकर आज़माएँ।',
    checkTitle: 'पुष्टि करने से पहले जवाब जाँचें।',
    checkHelp: 'काम सँभालने वाले के शब्दों की तुलना मौजूदा निर्देशों से करें।',
    correctedReply: 'सुधारा हुआ जवाब आज़माएँ',
    correctedHelp: 'इससे जवाब के खाने में उदाहरण भरेगा। उसे पढ़ें, फिर जवाब जाँचें।',
    reviewDifference: 'अंतर देखें',
    matchedTitle: 'जवाब मेल खाता है। अब पुष्टि करें।',
    matchedHelp: 'मेल खाते निर्देशों को पढ़ें और हैंडओवर की पुष्टि करें।',
    reviewConfirmation: 'देखें और पुष्टि करें',
    completeTitle: 'मौजूदा निर्देशों के लिए पुष्टि हो गई।',
    completeHelp: 'यह हैंडओवर की पुष्टि है। इससे वास्तविक काम पूरा हुआ दर्ज नहीं होता।',
    tryChange: 'एक निर्देश बदलकर देखें',
    changedTitle: 'निर्देश बदल गए हैं। नई योजना जाँचें।',
    changedHelp: 'बदला हुआ निर्देश पढ़ें और उसके लिए नया जवाब जाँचें।',
    reviewCurrent: 'मौजूदा अंतर देखें',
  },
  'mr-IN': {
    label: 'स्वतः करून पाहा · कॉल होणार नाही',
    mistakenTitle: 'दोन पार्सल थांबवायची आहेत. तपासलेल्या उत्तरात सर्व दहा पाठवण्याचे म्हटले आहे.',
    mistakenHelp: '8 पार्सल पाठवायची. 2 थांबवायची. आधी फरक पाहा, मग सुधारलेले उत्तर वापरून पाहा.',
    checkTitle: 'पुष्टी करण्यापूर्वी उत्तर तपासा.',
    checkHelp: 'काम स्वीकारणाऱ्याच्या शब्दांची सध्याच्या सूचनांशी तुलना करा.',
    correctedReply: 'सुधारलेले उत्तर वापरून पाहा',
    correctedHelp: 'यामुळे उत्तराच्या चौकटीत उदाहरण भरेल. ते वाचा, मग उत्तर तपासा.',
    reviewDifference: 'फरक पाहा',
    matchedTitle: 'उत्तर जुळते. आता पुष्टी करा.',
    matchedHelp: 'जुळणाऱ्या सूचना वाचा आणि हँडओव्हरची पुष्टी करा.',
    reviewConfirmation: 'पाहा आणि पुष्टी करा',
    completeTitle: 'सध्याच्या सूचनांसाठी पुष्टी झाली.',
    completeHelp: 'ही हँडओव्हरची पुष्टी आहे. यामुळे प्रत्यक्ष काम पूर्ण झाल्याची नोंद होत नाही.',
    tryChange: 'एक सूचना बदलून पाहा',
    changedTitle: 'सूचना बदलल्या आहेत. नवी योजना तपासा.',
    changedHelp: 'बदललेली सूचना वाचा आणि त्यासाठी नवे उत्तर तपासा.',
    reviewCurrent: 'सध्याचा फरक पाहा',
  },
} satisfies Record<Language, Record<string, string>>;

/** Fixture-specific copy and replies are offered only while the original example is intact. */
function isOriginalPlan(items: HandoverItem[]): boolean {
  if (items.length !== 3 || new Set(items.map((item) => item.id)).size !== 3) return false;
  const nagpur = items.find((item) => item.id === 'NAGPUR');
  const j1 = items.find((item) => item.id === 'J1');
  const j2 = items.find((item) => item.id === 'J2');
  if (!nagpur || !j1 || !j2) return false;
  if (items.some((item) => item.unit !== 'parcel' || item.owner !== null || item.revision !== 1))
    return false;
  const aliasesMatch = (item: HandoverItem, expected: string[]) =>
    item.aliases.length === expected.length &&
    expected.every((alias) => item.aliases.includes(alias));
  return (
    nagpur.label === 'Nagpur parcels' &&
    aliasesMatch(nagpur, ['Nagpur', 'नागपुर', 'नागपूर']) &&
    nagpur.quantity === 8 &&
    nagpur.action === 'dispatch' &&
    nagpur.notBefore === '15:00' &&
    nagpur.condition === null &&
    [j1, j2].every(
      (item) =>
        item.label === `Joshi · ${item.id}` &&
        aliasesMatch(item, ['Joshi', 'जोशी', `Joshi ${item.id}`]) &&
        item.quantity === 1 &&
        item.action === 'hold' &&
        item.notBefore === null &&
        item.condition === 'address confirmed',
    )
  );
}

/** A guide to the current example state. Its actions delegate to the existing review flow. */
export function DemoGuide({
  state,
  comparisons,
  language,
  busy,
  onCorrectedReply,
  onReviewDifference,
  onReviewConfirmation,
  onTryChange,
}: DemoGuideProps) {
  const titleId = useId();
  const correctionHelpId = useId();
  const copy = COPY[language];
  const original = isOriginalPlan(state.items);
  const latestIncoming = [...state.utterances]
    .reverse()
    .find((utterance) => utterance.role === 'incoming');
  const mistaken =
    original &&
    Object.values(DEMO_TRANSCRIPTS).some((example) => example.mistaken === latestIncoming?.text);
  const currentResults = state.items.map((item) =>
    comparisons.find(
      (result) => result.itemId === item.id && result.itemRevision === item.revision,
    ),
  );
  const matches =
    currentResults.length > 0 &&
    comparisons.length === currentResults.length &&
    currentResults.every((result) => result?.status === 'agreement' && !result.stale);
  const complete = matches && currentResults.every((result) => result?.confirmed);
  const changed = !original && state.items.some((item) => item.revision > 1);
  const offerCorrection = original && !matches;

  const title = complete
    ? copy.completeTitle
    : matches
      ? copy.matchedTitle
      : mistaken
        ? copy.mistakenTitle
        : changed
          ? copy.changedTitle
          : copy.checkTitle;
  const help = complete
    ? copy.completeHelp
    : matches
      ? copy.matchedHelp
      : mistaken
        ? copy.mistakenHelp
        : changed
          ? copy.changedHelp
          : copy.checkHelp;
  const changeItem =
    complete && original ? state.items.find((item) => item.id === 'J1') : undefined;

  return (
    <section
      className="demo-guide"
      data-testid="demo-guide"
      aria-labelledby={titleId}
      lang={language.slice(0, 2)}
    >
      <div className="demo-guide-copy" aria-live="polite" aria-atomic="true">
        <p className="demo-guide-label">{copy.label}</p>
        <h2 className="demo-guide-title" id={titleId}>
          {title}
        </h2>
        <p className="demo-guide-help">{help}</p>
      </div>
      {(!complete || changeItem) && (
        <div className="demo-guide-actions">
          {offerCorrection ? (
            <>
              <button
                type="button"
                className="button button-primary"
                data-testid="demo-correct-reply"
                disabled={busy}
                onClick={onCorrectedReply}
                aria-describedby={correctionHelpId}
              >
                {copy.correctedReply}
              </button>
              <button
                type="button"
                className="button"
                data-testid="demo-review-difference"
                disabled={busy}
                onClick={onReviewDifference}
              >
                {copy.reviewDifference}
              </button>
              <p className="demo-guide-help" id={correctionHelpId}>
                {copy.correctedHelp}
              </p>
            </>
          ) : changeItem ? (
            <button
              type="button"
              className="button button-primary"
              data-testid="demo-try-change"
              disabled={busy}
              onClick={() => onTryChange(changeItem)}
            >
              {copy.tryChange}
            </button>
          ) : matches ? (
            <button
              type="button"
              className="button button-primary"
              data-testid="demo-review-confirmation"
              disabled={busy}
              onClick={onReviewConfirmation}
            >
              {copy.reviewConfirmation}
            </button>
          ) : (
            <button
              type="button"
              className="button button-primary"
              data-testid="demo-review-difference"
              disabled={busy}
              onClick={onReviewDifference}
            >
              {changed ? copy.reviewCurrent : copy.reviewDifference}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
