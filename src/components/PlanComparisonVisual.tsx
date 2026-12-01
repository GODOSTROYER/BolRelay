import { Box, Check, Clock3, LockKeyhole, MessageSquare, UserRound } from 'lucide-react';
import type {
  ClaimField,
  HandoverState,
  ItemComparison,
  Language,
  WorkAction,
} from '../domain/types';
import {
  buildComparisonView,
  type ComparisonLaneEntry,
  type ComparisonViewStatus,
  type VisualFact,
} from '../lib/comparisonView';
import { conditionLabel, fieldName, unitLabel } from '../lib/language';
import '../comparison-visual.css';

const words = {
  'en-IN': {
    approved: 'Approved plan',
    checked: 'Checked reply',
    waiting: 'No checked reply',
    waitingHelp: 'Check a reply to compare.',
    empty: 'No instructions yet',
    notStated: 'Not stated',
    none: 'None',
    unclear: 'Unclear',
    different: 'Differs',
    matches: 'Matches',
    confirmed: 'Confirmed',
    stale: 'Earlier reply',
    shared: 'Shared total',
    perItemNotStated: 'Individual quantity not stated',
    current: 'Current',
    from: 'From',
    quantity: 'Quantity',
    unit: 'Unit',
    action: 'Action',
    condition: 'Condition',
    conditionMissing: 'Condition missing',
    until: 'Until',
  },
  'hi-IN': {
    approved: 'स्वीकृत योजना',
    checked: 'जाँचा गया जवाब',
    waiting: 'अभी जवाब नहीं जाँचा',
    waitingHelp: 'तुलना के लिए जवाब जाँचें।',
    empty: 'अभी निर्देश नहीं हैं',
    notStated: 'नहीं बताया',
    none: 'कोई नहीं',
    unclear: 'अस्पष्ट',
    different: 'अंतर है',
    matches: 'मेल खाता है',
    confirmed: 'पुष्टि हुई',
    stale: 'पुराना जवाब',
    shared: 'साझा कुल',
    perItemNotStated: 'हर सामान की संख्या नहीं बताई',
    current: 'मौजूदा',
    from: 'से',
    quantity: 'संख्या',
    unit: 'इकाई',
    action: 'काम',
    condition: 'शर्त',
    conditionMissing: 'शर्त नहीं बताई',
    until: 'शर्त:',
  },
  'mr-IN': {
    approved: 'मान्य योजना',
    checked: 'तपासलेले उत्तर',
    waiting: 'अजून उत्तर तपासलेले नाही',
    waitingHelp: 'तुलनेसाठी उत्तर तपासा.',
    empty: 'अजून सूचना नाहीत',
    notStated: 'उल्लेख नाही',
    none: 'नाही',
    unclear: 'अस्पष्ट',
    different: 'फरक आहे',
    matches: 'जुळते',
    confirmed: 'पुष्टी झाली',
    stale: 'आधीचे उत्तर',
    shared: 'एकत्रित संख्या',
    perItemNotStated: 'प्रत्येक वस्तूची संख्या सांगितलेली नाही',
    current: 'सध्याची',
    from: 'पासून',
    quantity: 'संख्या',
    unit: 'एकक',
    action: 'काम',
    condition: 'अट',
    conditionMissing: 'अट सांगितली नाही',
    until: 'अट:',
  },
} satisfies Record<Language, Record<string, string>>;

const actions: Record<Language, Record<WorkAction, string>> = {
  'en-IN': { dispatch: 'Dispatch', hold: 'Hold', pack: 'Pack', collect: 'Collect' },
  'hi-IN': { dispatch: 'भेजें', hold: 'रोकें', pack: 'पैक करें', collect: 'ले लें' },
  'mr-IN': { dispatch: 'पाठवा', hold: 'थांबवा', pack: 'पॅक करा', collect: 'घ्या' },
};

function statusLabel(status: ComparisonViewStatus, language: Language) {
  const copy = words[language];
  if (status === 'plan') return copy.approved;
  if (status === 'not-stated') return copy.notStated;
  if (status === 'uncertain') return copy.unclear;
  return copy[status];
}

function fromTime(value: string, language: Language) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  let time = value;
  if (match) {
    const hour = Number(match[1]);
    const minute = match[2]!;
    if (hour >= 0 && hour < 24 && Number(minute) < 60) {
      time = `${hour % 12 || 12}${minute === '00' ? '' : `:${minute}`} ${hour < 12 ? 'AM' : 'PM'}`;
    }
  }
  return language === 'en-IN'
    ? `${words[language].from} ${time}`
    : `${time} ${words[language].from}`;
}

function DetailChip({
  field,
  fact,
  needed,
  language,
  action,
}: {
  field: 'notBefore' | 'condition' | 'owner';
  fact: VisualFact<string | null>;
  needed: boolean;
  language: Language;
  action?: WorkAction;
}) {
  const copy = words[language];
  const Icon = field === 'notBefore' ? Clock3 : field === 'condition' ? LockKeyhole : UserRound;
  const explicitNone = fact.certainty === 'known' && fact.value === null;
  if (explicitNone && !needed) return null;
  if (fact.certainty === 'missing' && !needed) return null;
  const value =
    typeof fact.value === 'string'
      ? field === 'notBefore'
        ? fromTime(fact.value, language)
        : field === 'condition'
          ? `${action === 'hold' ? `${copy.until} ` : ''}${conditionLabel(fact.value, language)}`
          : fact.value
      : undefined;
  const label = field === 'condition' ? copy.condition : fieldName(field, language);
  const text =
    fact.certainty === 'known'
      ? explicitNone
        ? `${label} · ${copy.none}`
        : value
      : fact.certainty === 'uncertain'
        ? `${value ?? label} · ${copy.unclear}`
        : field === 'condition'
          ? copy.conditionMissing
          : `${label} · ${copy.notStated}`;
  return (
    <span
      className={`comparison-visual-chip${fact.certainty !== 'known' || explicitNone ? ' is-unresolved' : ''}`}
    >
      <Icon size={11} aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}

function LaneEntry({
  entry,
  language,
  approved,
}: {
  entry: ComparisonLaneEntry;
  language: Language;
  approved: boolean;
}) {
  const copy = words[language];
  const { facts } = entry;
  const quantityKnown = facts.quantity.kind === 'exact' || facts.quantity.kind === 'shared';
  // A shared claim supplies context, not an allocated quantity for this individual item.
  const quantity = facts.quantity.kind === 'exact' ? facts.quantity.value : undefined;
  const unit = facts.unit.certainty === 'known' ? facts.unit.value : undefined;
  const action = facts.action.certainty === 'known' ? facts.action.value : undefined;
  const missingCore = (['quantity', 'unit', 'action'] satisfies ClaimField[]).filter((field) => {
    if (field === 'quantity') return !quantityKnown;
    return facts[field].certainty !== 'known';
  });
  // Compress a shared name without removing any of the named item identities.
  const namedGroups: { name: string; ids: string[] }[] = [];
  for (const label of entry.labels) {
    const parts = label.split(' · ');
    const previous = namedGroups[namedGroups.length - 1];
    if (parts.length === 2 && previous?.name === parts[0] && previous.ids.length) {
      previous.ids.push(parts[1]!);
    } else {
      namedGroups.push({
        name: parts.length === 2 ? parts[0]! : label,
        ids: parts.length === 2 ? [parts[1]!] : [],
      });
    }
  }
  const identity = namedGroups
    .map(({ name, ids }) => `${name}${ids.length ? ` · ${ids.join(' + ')}` : ''}`)
    .join(' + ');
  return (
    <li
      className={`comparison-visual-entry is-${entry.status}`}
      data-testid={approved ? 'plan-entry' : 'checked-entry'}
      data-item-ids={entry.itemIds.join(',')}
      data-status={entry.status}
      data-action={action}
      data-quantity={quantity}
      data-unit={unit}
      data-quantity-kind={facts.quantity.kind}
      aria-label={entry.labels.join('; ')}
    >
      {entry.status === 'stale' && (
        <span className="comparison-visual-old">
          {copy.stale} · r{entry.readbackRevision} / {copy.current} r{entry.currentRevision}
        </span>
      )}
      <span className="comparison-visual-identity">{identity}</span>
      {entry.glyphCount !== null && (
        <div className="comparison-visual-parcels" aria-hidden="true">
          {Array.from({ length: entry.glyphCount }, (_, index) => (
            <Box key={index} strokeWidth={1.4} />
          ))}
        </div>
      )}
      <div className="comparison-visual-fact">
        <span className="comparison-visual-amount">
          <strong
            className="comparison-visual-number"
            aria-label={facts.quantity.kind === 'shared' ? copy.perItemNotStated : undefined}
          >
            {quantity === undefined ? (facts.quantity.kind === 'uncertain' ? '?' : '—') : quantity}
          </strong>{' '}
          {unit && (
            <span className="comparison-visual-unit">{unitLabel(unit, language, quantity)}</span>
          )}
        </span>{' '}
        <span className={`comparison-visual-action${!action ? ' is-unknown' : ''}`}>
          {action
            ? actions[language][action]
            : facts.action.certainty === 'uncertain'
              ? copy.unclear
              : copy.notStated}
        </span>
      </div>
      {facts.quantity.kind === 'shared' && (
        <span className="comparison-visual-shared">
          {copy.shared}: {facts.quantity.value}
          {unit ? ` ${unitLabel(unit, language, facts.quantity.value)}` : ''} ·{' '}
          {facts.quantity.itemIds.join(' + ')}
        </span>
      )}
      <div className="comparison-visual-details">
        {missingCore
          .filter((field) => field !== 'action')
          .map((field) => (
            <span className="comparison-visual-chip is-unresolved" key={field}>
              {field === 'quantity' ? copy.quantity : copy.unit} ·{' '}
              {(field === 'quantity' ? facts.quantity.kind : facts.unit.certainty) === 'missing'
                ? copy.notStated
                : copy.unclear}
            </span>
          ))}
        <DetailChip
          field="notBefore"
          fact={facts.notBefore}
          needed={entry.attentionFields.includes('notBefore')}
          language={language}
        />
        <DetailChip
          field="condition"
          fact={facts.condition}
          needed={entry.attentionFields.includes('condition')}
          language={language}
          action={action ?? undefined}
        />
        <DetailChip
          field="owner"
          fact={facts.owner}
          needed={entry.attentionFields.includes('owner')}
          language={language}
        />
        {!approved && entry.status !== 'stale' && (
          <span className={`comparison-visual-state is-${entry.status}`}>
            {entry.status === 'confirmed' && <Check size={11} aria-hidden="true" />}
            {statusLabel(entry.status, language)}
          </span>
        )}
      </div>
    </li>
  );
}

export function PlanComparisonVisual({
  state,
  comparisons,
  language,
}: {
  state: HandoverState;
  comparisons: ItemComparison[];
  language: Language;
}) {
  const view = buildComparisonView(state, comparisons);
  const copy = words[language];
  return (
    <div
      className="comparison-visual"
      data-testid="plan-comparison-visual"
      data-status={view.summary.status}
      lang={language}
    >
      <section
        className="comparison-visual-lane is-approved"
        data-testid="approved-plan"
        aria-label={copy.approved}
      >
        <h3 className="comparison-visual-lane-title">
          <Check size={12} aria-hidden="true" />
          {copy.approved}
        </h3>
        {view.approved.length ? (
          <ul className="comparison-visual-entries">
            {view.approved.map((entry) => (
              <LaneEntry key={entry.key} entry={entry} language={language} approved />
            ))}
          </ul>
        ) : (
          <p className="comparison-visual-empty">{copy.empty}</p>
        )}
      </section>
      <section
        className="comparison-visual-lane is-checked"
        data-testid="checked-plan"
        aria-label={copy.checked}
      >
        <h3 className="comparison-visual-lane-title">
          <MessageSquare size={12} aria-hidden="true" />
          {copy.checked}
        </h3>
        {view.hasCheckedReply ? (
          <ul className="comparison-visual-entries">
            {view.checked.map((entry) => (
              <LaneEntry key={entry.key} entry={entry} language={language} approved={false} />
            ))}
          </ul>
        ) : (
          <div className="comparison-visual-empty" data-testid="checked-plan-waiting">
            <span className="comparison-visual-waiting-mark" aria-hidden="true">
              —
            </span>
            <strong>{copy.waiting}</strong>
            <span>{copy.waitingHelp}</span>
          </div>
        )}
      </section>
    </div>
  );
}
