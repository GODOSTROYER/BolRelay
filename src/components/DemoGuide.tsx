import { useId } from 'react';
import { ArrowRight, ClipboardPenLine } from 'lucide-react';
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
    label: 'Example · no call',
    correctedReply: 'Fill corrected example',
    correctedHelp: 'Fills a draft. Check the reply before confirming.',
    reviewDifference: 'Review difference',
    reviewConfirmation: 'Review & confirm',
    tryChange: 'Try an instruction change',
  },
  'hi-IN': {
    label: 'उदाहरण · कोई कॉल नहीं',
    correctedReply: 'सुधारा हुआ उदाहरण भरें',
    correctedHelp: 'इससे जवाब भरेगा। पुष्टि करने से पहले उसे जाँचें।',
    reviewDifference: 'अंतर देखें',
    reviewConfirmation: 'देखें और पुष्टि करें',
    tryChange: 'एक निर्देश बदलकर देखें',
  },
  'mr-IN': {
    label: 'उदाहरण · कॉल होणार नाही',
    correctedReply: 'सुधारलेले उदाहरण भरा',
    correctedHelp: 'यामुळे उत्तर भरेल. पुष्टी करण्यापूर्वी ते तपासा.',
    reviewDifference: 'फरक पाहा',
    reviewConfirmation: 'पाहा आणि पुष्टी करा',
    tryChange: 'एक सूचना बदलून पाहा',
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

/** Example-only actions. Filling a draft never changes the checked result. */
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
  const correctionHelpId = useId();
  const copy = COPY[language];
  const original = isOriginalPlan(state.items);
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
  const changeItem =
    complete && original ? state.items.find((item) => item.id === 'J1') : undefined;
  const offerCorrection = original && !matches;

  return (
    <div className="demo-guide" data-testid="demo-guide" lang={language.slice(0, 2)}>
      <span className="demo-guide-label">{copy.label}</span>
      {offerCorrection ? (
        <>
          <button
            type="button"
            className="demo-guide-action"
            data-testid="demo-correct-reply"
            disabled={busy}
            onClick={onCorrectedReply}
            aria-describedby={correctionHelpId}
          >
            <ClipboardPenLine size={15} aria-hidden="true" />
            {copy.correctedReply}
          </button>
          <span className="sr-only" id={correctionHelpId}>
            {copy.correctedHelp}
          </span>
        </>
      ) : changeItem ? (
        <button
          type="button"
          className="demo-guide-action"
          data-testid="demo-try-change"
          disabled={busy}
          onClick={() => onTryChange(changeItem)}
        >
          {copy.tryChange}
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      ) : !complete ? (
        <button
          type="button"
          className="demo-guide-action"
          data-testid={matches ? 'demo-review-confirmation' : 'demo-review-difference'}
          disabled={busy}
          onClick={matches ? onReviewConfirmation : onReviewDifference}
        >
          {matches ? copy.reviewConfirmation : copy.reviewDifference}
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
