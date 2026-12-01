import {
  Check,
  CheckCheck,
  CircleAlert,
  Clock3,
  LockKeyhole,
  Pencil,
  ShieldCheck,
  UnlockKeyhole,
  UserRound,
} from 'lucide-react';
import type { HandoverState, HandoverItem, ItemComparison, Language } from '../domain/types';
import { comparisonLabel, conditionLabel, ui, unitLabel } from '../lib/language';
import '../comparison-panel.css';

export function describeItem(item: HandoverItem): string {
  const action = { dispatch: 'Dispatch', hold: 'Hold', pack: 'Pack', collect: 'Collect' }[
    item.action
  ];
  const clock = item.notBefore
    ? new Date(`2000-01-01T${item.notBefore}:00`).toLocaleTimeString('en-IN', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      })
    : '';
  return [
    action + (clock ? ` after ${clock}` : ''),
    item.condition ? `${item.action === 'hold' ? 'until' : 'when'} ${item.condition}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function statusLabel(result?: ItemComparison): string {
  if (!result) return 'Awaiting read-back';
  if (result.confirmed) return 'Confirmed';
  if (result.stale) return 'Check again';
  return {
    agreement: 'Matches',
    contradiction: 'Clarify',
    omission: 'Not mentioned',
    uncertainty: 'Unclear',
  }[result.status];
}

export function ActionBoard({
  state,
  comparisons,
  onConfirm,
  onConfirmAll,
  onEdit,
  onRelease,
  language = 'en-IN',
  busy = false,
}: {
  state: HandoverState;
  comparisons: ItemComparison[];
  onConfirm: (id: string) => void;
  onConfirmAll: () => void;
  onEdit: (item: HandoverItem) => void;
  onRelease: (item: HandoverItem) => void;
  language?: Language;
  busy?: boolean;
}) {
  const hasReadback = state.utterances.some((utterance) => utterance.role === 'incoming');
  const confirmed = comparisons.filter((result) => result.confirmed).length;
  const allAgree =
    state.items.length > 0 &&
    comparisons.every((result) => result.status === 'agreement' && !result.stale);
  const complete = confirmed === state.items.length && state.items.length > 0;
  const unresolved = comparisons.filter(
    (result) => result.status !== 'agreement' || result.stale,
  ).length;
  const copy = (english: string, hindi: string, marathi: string) =>
    language === 'hi-IN' ? hindi : language === 'mr-IN' ? marathi : english;
  const actionLabels = {
    dispatch: copy('Dispatch', 'भेजें', 'पाठवा'),
    hold: copy('Hold', 'रोकें', 'थांबवा'),
    pack: copy('Pack', 'पैक करें', 'पॅक करा'),
    collect: copy('Collect', 'ले लें', 'घ्या'),
  };
  return (
    <aside className="action-column compact-action-column" lang={language}>
      <section className="panel action-board" aria-labelledby="action-board-title">
        <div className="section-heading">
          <h2 id="action-board-title">{copy('Instructions', 'निर्देश', 'सूचना')}</h2>
          <span className="muted">
            {state.items.length} {ui(language, 'items')}
          </span>
        </div>
        <div className="action-items">
          {state.items.map((item) => {
            const result = comparisons.find((comparison) => comparison.itemId === item.id);
            const status = result?.confirmed ? 'confirmed' : (result?.status ?? 'omission');
            const currentMatch = result?.status === 'agreement' && !result.stale;
            const displayStatus = hasReadback
              ? comparisonLabel(result, language)
              : ui(language, 'waiting');
            const clock = item.notBefore
              ? new Date(`2000-01-01T${item.notBefore}:00`).toLocaleTimeString(language, {
                  hour: 'numeric',
                  minute: '2-digit',
                  hour12: true,
                })
              : '';
            return (
              <article
                key={item.id}
                className={`action-item status-${status}`}
                data-testid={`item-${item.id}`}
                data-status={result?.status ?? 'omission'}
                data-confirmed={String(result?.confirmed ?? false)}
                data-revision={item.revision}
                data-action={item.action}
              >
                <div className="item-heading">
                  <span
                    className={`item-check-icon ${!hasReadback ? 'is-waiting' : result?.confirmed || currentMatch ? 'is-matched' : 'needs-check'}`}
                    title={displayStatus}
                    aria-hidden="true"
                  >
                    {!hasReadback ? (
                      <Clock3 size={17} />
                    ) : result?.confirmed ? (
                      <CheckCheck size={17} />
                    ) : currentMatch ? (
                      <Check size={17} />
                    ) : result?.stale ? (
                      <Clock3 size={17} />
                    ) : (
                      <CircleAlert size={17} />
                    )}
                  </span>
                  <div className="item-title">
                    <div className="item-title-row">
                      <h3>{item.label}</h3>
                      <span className="item-quantity">
                        {item.quantity} {unitLabel(item.unit, language, item.quantity)}
                      </span>
                    </div>
                    <div className="item-facts">
                      <span className={`item-fact item-action is-${item.action}`}>
                        {item.action === 'hold' && <LockKeyhole size={12} aria-hidden="true" />}
                        {actionLabels[item.action]}
                      </span>
                      {item.notBefore && (
                        <span
                          className="item-fact item-time"
                          aria-label={`${copy('At or after', 'समय या उसके बाद', 'या वेळेला किंवा नंतर')} ${clock}`}
                          title={`${copy('At or after', 'समय या उसके बाद', 'या वेळेला किंवा नंतर')} ${clock}`}
                        >
                          <Clock3 size={12} aria-hidden="true" />≥ {clock}
                        </span>
                      )}
                      {item.condition && (
                        <span className="item-fact item-condition">
                          {item.action === 'hold'
                            ? copy('Until ', 'शर्त: ', 'अट: ')
                            : copy('Requires ', 'ज़रूरी शर्त: ', 'आवश्यक अट: ')}
                          {conditionLabel(item.condition, language)}
                        </span>
                      )}
                      {item.owner && (
                        <span className="item-fact item-owner">
                          <UserRound size={12} aria-hidden="true" />
                          {item.owner}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="icon-button item-edit"
                    disabled={busy}
                    onClick={() => onEdit(item)}
                    aria-label={`${copy('Edit', 'बदलें', 'बदला')} ${item.id}`}
                    data-testid={`edit-${item.id}`}
                  >
                    <Pencil size={15} />
                  </button>
                </div>
                <div className="item-footer">
                  <div className="item-check-state">
                    <span
                      id={`item-confirmation-${item.id}`}
                      tabIndex={-1}
                      className={`status-pill ${!hasReadback ? 'neutral' : result?.confirmed || currentMatch ? 'positive' : 'attention'}`}
                    >
                      {displayStatus}
                    </span>
                    <span
                      className={`item-revision${item.revision > 1 ? ' is-revised' : ''}`}
                      title={`${ui(language, 'currentInstruction')} · ${item.revision}`}
                    >
                      r{item.revision}
                    </span>
                  </div>
                  <div className="item-buttons">
                    {item.action === 'hold' && (
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => onRelease(item)}
                        data-testid={`release-${item.id}`}
                        aria-label={`${ui(language, 'updateInstruction')} ${item.id}`}
                      >
                        <UnlockKeyhole size={13} />
                        {ui(language, 'updateInstruction')}
                      </button>
                    )}
                    {!result?.confirmed && (
                      <button
                        className="text-button confirm-item"
                        type="button"
                        data-testid={`confirm-${item.id}`}
                        aria-label={`${ui(language, 'confirm')} ${item.id}`}
                        disabled={
                          busy || result?.status !== 'agreement' || result.stale || result.confirmed
                        }
                        onClick={() => onConfirm(item.id)}
                      >
                        {ui(language, 'confirm')}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        {state.items.length === 0 && (
          <p className="empty-copy" lang="en">
            Add the first item to start this handover.
          </p>
        )}
      </section>
      <section className={`completion-panel ${complete ? 'complete' : ''}`} aria-live="polite">
        <div className="completion-title">
          {!hasReadback ? (
            <Clock3 size={20} />
          ) : complete ? (
            <ShieldCheck size={20} />
          ) : (
            <CheckCheck size={20} />
          )}
          <h3 id="handover-completion" tabIndex={-1}>
            {!hasReadback
              ? ui(language, 'waiting')
              : `${confirmed} / ${state.items.length} ${ui(language, 'confirmed')}`}
          </h3>
        </div>
        <div className="confirmation-track" aria-hidden="true">
          {state.items.map((item) => (
            <span
              key={item.id}
              className={
                comparisons.find((result) => result.itemId === item.id)?.confirmed
                  ? 'is-confirmed'
                  : ''
              }
            />
          ))}
        </div>
        {!complete && (
          <p className="completion-next-action">
            {!hasReadback
              ? copy(
                  'Check a reply before confirming.',
                  'पुष्टि से पहले योजना जाँचें।',
                  'पुष्टीपूर्वी उत्तर तपासा.',
                )
              : allAgree
                ? ui(language, 'matchedHelp')
                : language === 'en-IN'
                  ? `${unresolved} ${unresolved === 1 ? 'item needs' : 'items need'} clarification.`
                  : `${unresolved} ${ui(language, 'items')} · ${ui(language, 'clarifyTitle')}`}
          </p>
        )}
        {!complete && (
          <button
            id="confirm-handover"
            className="button button-full button-primary"
            type="button"
            data-testid="confirm-handover"
            onClick={onConfirmAll}
            disabled={busy || !allAgree || complete}
          >
            {ui(language, 'confirmAll')}
          </button>
        )}
        <p className="confirmation-disclosure">{ui(language, 'meaning')}</p>
      </section>
    </aside>
  );
}
