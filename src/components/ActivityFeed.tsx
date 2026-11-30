import {
  ArrowRight,
  Check,
  FileText,
  History,
  MessageSquare,
  Pencil,
  RotateCcw,
} from 'lucide-react';
import type { HandoverItem, HandoverState } from '../domain/types';
import { AudioClip } from './ComparisonPanel';

const changedFields = [
  ['label', 'Name'],
  ['quantity', 'Quantity'],
  ['unit', 'Unit'],
  ['action', 'Action'],
  ['notBefore', 'Earliest time'],
  ['condition', 'Prerequisite'],
  ['owner', 'Owner'],
] as const;
function revisionChanges(before: HandoverItem | undefined, after: HandoverItem) {
  if (!before) return [];
  return changedFields.flatMap(([field, label]) =>
    before[field] === after[field]
      ? []
      : [{ label, before: before[field] ?? 'None', after: after[field] ?? 'None' }],
  );
}

export function ActivityFeed({ state, onBack }: { state: HandoverState; onBack: () => void }) {
  return (
    <section className="panel activity-panel">
      <div className="section-heading">
        <div>
          <h2 id="activity-heading" tabIndex={-1}>
            Handover activity
          </h2>
          <p className="muted">Instructions, read-backs, and confirmations in order.</p>
        </div>
        <button type="button" className="button button-small" onClick={onBack}>
          <RotateCcw size={15} />
          Back to handover
        </button>
      </div>
      <ol className="activity-list">
        {[...state.events].reverse().map((event) => {
          const Icon =
            event.type === 'item-confirmed'
              ? Check
              : event.type === 'readback-recorded'
                ? MessageSquare
                : event.type === 'item-revised'
                  ? Pencil
                  : event.type === 'created'
                    ? FileText
                    : History;
          return (
            <li key={event.id}>
              <span className={`event-icon event-${event.type}`}>
                <Icon size={16} />
              </span>
              <div className="event-content">
                <h3>{event.message}</h3>
                <time dateTime={event.createdAt}>
                  {new Date(event.createdAt).toLocaleString('en-IN', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </time>
                {event.before && event.after && (
                  <div className="event-diff">
                    {event.after.map((item) => {
                      const prior = event.before?.find((before) => before.id === item.id);
                      return (
                        <div className="event-revision" key={item.id}>
                          <div className="event-revision-heading">
                            <strong>{item.label}</strong>
                            <span>
                              r{prior?.revision ?? '—'} → r{item.revision}
                            </span>
                          </div>
                          {revisionChanges(prior, item).map((change) => (
                            <div className="event-change" key={change.label}>
                              <span className="event-change-label">{change.label}</span>
                              <span className="sr-only">From </span>
                              <span className="event-change-before">{change.before}</span>
                              <ArrowRight size={13} aria-hidden="true" />
                              <span className="sr-only"> to </span>
                              <strong>{change.after}</strong>
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {state.utterances.length > 0 && (
        <div className="transcript-archive">
          <h3>Source transcripts</h3>
          {[...state.utterances].reverse().map((utterance) => (
            <details key={utterance.utteranceId}>
              <summary>
                <span>
                  {utterance.role === 'outgoing' ? state.outgoingName : state.incomingName} ·{' '}
                  {utterance.role === 'outgoing' ? 'Outgoing' : 'Incoming'}
                </span>
                <time dateTime={utterance.createdAt}>
                  {new Date(utterance.createdAt).toLocaleTimeString('en-IN', {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </time>
              </summary>
              <p lang={utterance.language}>{utterance.text}</p>
              <AudioClip utteranceId={utterance.utteranceId} />
              <span className="parser-label">
                {utterance.parser === 'model' ? 'Model extraction' : 'Local rule extraction'}
              </span>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
