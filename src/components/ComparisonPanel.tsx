import { useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  TriangleAlert,
  Volume2,
} from 'lucide-react';
import type { HandoverState, ItemComparison, Language } from '../domain/types';
import { getAudio } from '../lib/persistence';
import {
  clarificationQuestion,
  describeInstruction,
  fieldName,
  findingLabel,
  languageName,
  ui,
} from '../lib/language';
import { SpeakButton } from './SpeakButton';
import { LanguagePairNote } from './LanguagePairNote';
import { PlanComparisonVisual } from './PlanComparisonVisual';
import '../comparison-panel.css';

export function AudioClip({ utteranceId }: { utteranceId: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    setSrc('');
    let live = true;
    let url = '';
    void getAudio(utteranceId)
      .then((blob) => {
        if (blob && live) {
          url = URL.createObjectURL(blob);
          setSrc(url);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [utteranceId]);
  return src ? (
    <div className="evidence-audio">
      <Volume2 size={14} />
      <audio src={src} controls preload="metadata" aria-label="Play original recording" />
    </div>
  ) : null;
}

export function ComparisonPanel({
  state,
  comparisons,
  onClarify,
  onReviewConfirmation,
  language = 'en-IN',
  busy = false,
}: {
  state: HandoverState;
  comparisons: ItemComparison[];
  onClarify: (itemId: string) => void;
  onReviewConfirmation?: () => void;
  language?: Language;
  busy?: boolean;
}) {
  const issues = comparisons.filter((result) => result.status !== 'agreement' || result.stale);
  const hasReadback = state.utterances.some((utterance) => utterance.role === 'incoming');
  const complete = comparisons.length > 0 && comparisons.every((result) => result.confirmed);
  const matched = hasReadback && !issues.length;
  const copy = (english: string, hindi: string, marathi: string) =>
    language === 'hi-IN' ? hindi : language === 'mr-IN' ? marathi : english;
  // Keep the open evidence for unresolved items first. Matched items remain
  // inspectable after correction instead of losing their source quotations.
  const evidenceResults = [...issues, ...comparisons.filter((result) => !issues.includes(result))];
  const evidenceIds = new Set(
    state.items.flatMap((item) => item.evidence.map((evidence) => evidence.utteranceId)),
  );
  for (const result of comparisons) {
    for (const evidence of result.evidence) evidenceIds.add(evidence.utteranceId);
    const readback = state.readbacks[result.itemId];
    if (readback) evidenceIds.add(readback.utteranceId);
  }
  const originalUtterances = state.utterances.filter((utterance) =>
    evidenceIds.has(utterance.utteranceId),
  );
  return (
    <section
      className={`comparison-panel comparison-workbench${!hasReadback ? ' waiting-panel' : matched ? ' agreement-panel' : ''}`}
      aria-labelledby="comparison-title"
      lang={language}
    >
      <div className="comparison-heading">
        {!hasReadback ? (
          <CircleHelp size={21} aria-hidden="true" />
        ) : matched ? (
          <CheckCircle2 size={21} aria-hidden="true" />
        ) : (
          <TriangleAlert size={21} aria-hidden="true" />
        )}
        <h2 id="comparison-title" tabIndex={-1}>
          {!hasReadback
            ? ui(language, 'waiting')
            : complete
              ? ui(language, 'completeTitle')
              : matched
                ? copy(
                    'Plan matches · confirmation needed',
                    'योजना मिली · पुष्टि बाकी है',
                    'योजना जुळली · पुष्टी बाकी आहे',
                  )
                : language === 'en-IN'
                  ? `${issues.length} ${issues.length === 1 ? 'item needs' : 'items need'} clarification`
                  : `${issues.length} ${ui(language, 'items')} · ${ui(language, 'clarifyTitle')}`}
        </h2>
      </div>
      <LanguagePairNote
        state={state}
        itemIds={issues.length ? issues.map((result) => result.itemId) : undefined}
        language={language}
      />
      <PlanComparisonVisual state={state} comparisons={comparisons} language={language} />
      {hasReadback && issues.length > 0 && (
        <div className="comparison-issue-list" aria-label={ui(language, 'clarifyTitle')}>
          {issues.map((result) => {
            const item = state.items.find((entry) => entry.id === result.itemId)!;
            return (
              <button
                key={item.id}
                type="button"
                className="comparison-issue-action"
                data-testid={`clarify-${item.id}`}
                disabled={busy}
                onClick={() => onClarify(item.id)}
                aria-label={`${ui(language, 'clarify')}: ${item.label}`}
              >
                <span className="comparison-issue-name">
                  <strong>{item.label}</strong>
                  {result.stale && <span>{ui(language, 'checkAgain')}</span>}
                </span>
                <span className="comparison-issue-link">
                  {copy('Clarify', 'स्पष्ट करें', 'स्पष्ट करा')}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </span>
              </button>
            );
          })}
        </div>
      )}
      {matched && onReviewConfirmation && !complete && (
        <button
          type="button"
          className="button comparison-review-confirmation"
          onClick={onReviewConfirmation}
          disabled={busy}
        >
          {copy('Review & confirm', 'देखें और पुष्टि करें', 'पाहा आणि पुष्टी करा')}
          <ArrowUpRight size={15} aria-hidden="true" />
        </button>
      )}
      <details className="comparison-evidence" data-testid="comparison-evidence">
        <summary>
          <ChevronDown size={15} aria-hidden="true" />
          <span>{copy('Original words', 'मूल शब्द', 'मूळ शब्द')}</span>
        </summary>
        <div className="comparison-evidence-content">
          {evidenceResults.map((result) => {
            const item = state.items.find((entry) => entry.id === result.itemId)!;
            const readback = state.readbacks[item.id];
            const source = item.evidence[0];
            const spoken = result.evidence
              .map((evidence) => evidence.text)
              .filter((text, i, all) => all.indexOf(text) === i)
              .join(' ');
            return (
              <details key={`${item.id}-${item.revision}`} className="discrepancy" open>
                <summary>
                  <div>
                    <h3>{item.label}</h3>
                    <span>
                      {copy('Current instruction', 'मौजूदा निर्देश', 'सध्याची सूचना')} r{item.revision}
                      {readback &&
                        ` · ${copy('Read-back', 'जवाब', 'उत्तर')} r${readback.itemRevision}`}
                      {result.stale && ` · ${ui(language, 'checkAgain')}`}
                    </span>
                  </div>
                  <ChevronDown size={17} />
                </summary>
                <div className="discrepancy-body">
                  <div className="evidence-quote">
                    <ArrowUpRight size={17} />
                    <div>
                      <span className="quote-label">
                        {source
                          ? item.evidenceFields?.length
                            ? `${ui(language, 'outgoingChange')}: ${item.evidenceFields.map((field) => fieldName(field, language)).join(', ')}`
                            : ui(language, 'source')
                          : ui(language, 'currentInstruction')}
                      </span>
                      <p
                        lang={
                          state.utterances.find(
                            (utterance) => utterance.utteranceId === source?.utteranceId,
                          )?.language ?? language
                        }
                      >
                        {source?.text || describeInstruction(item, language)}
                      </p>
                    </div>
                  </div>
                  <div className="evidence-quote">
                    <ArrowDownLeft size={17} />
                    <div>
                      <span className="quote-label">{ui(language, 'incoming')}</span>
                      <p
                        lang={
                          state.utterances.find(
                            (utterance) => utterance.utteranceId === readback?.utteranceId,
                          )?.language ?? language
                        }
                      >
                        {spoken || ui(language, 'absent')}
                      </p>
                    </div>
                  </div>
                  {result.findings.length > 0 && (
                    <ul className="finding-list">
                      {result.findings.map((finding) => (
                        <li key={finding.id}>{findingLabel(finding, language)}</li>
                      ))}
                    </ul>
                  )}
                  {hasReadback && (result.status !== 'agreement' || result.stale) && (
                    <>
                      <p className="clarification-question">
                        {clarificationQuestion(item, result, language)}
                      </p>
                      <SpeakButton
                        text={clarificationQuestion(item, result, language)}
                        language={language}
                        contextKey={`${state.id}:${item.id}:${item.revision}:${readback?.utteranceId ?? ''}`}
                        label={ui(language, 'listenQuestion')}
                      />
                    </>
                  )}
                </div>
              </details>
            );
          })}
          {originalUtterances.length > 0 && (
            <div className="comparison-original-transcripts">
              <h3>{copy('Full saved transcripts', 'सहेजे गए पूरे शब्द', 'जतन केलेला संपूर्ण मजकूर')}</h3>
              {originalUtterances.map((utterance) => (
                <article key={utterance.utteranceId} className="comparison-original-transcript">
                  <div className="comparison-transcript-meta">
                    <strong>
                      {ui(language, utterance.role === 'outgoing' ? 'source' : 'incoming')}
                    </strong>
                    <span>{languageName(utterance.language, language)}</span>
                    <span>
                      {utterance.parser === 'model'
                        ? copy('Model interpretation', 'मॉडल से अर्थ निकाला गया', 'मॉडेलने अर्थ लावला')
                        : copy(
                            'Local interpretation',
                            'स्थानीय नियमों से अर्थ निकाला गया',
                            'स्थानिक नियमांनी अर्थ लावला',
                          )}
                    </span>
                  </div>
                  <blockquote lang={utterance.language}>{utterance.text}</blockquote>
                  <AudioClip utteranceId={utterance.utteranceId} />
                </article>
              ))}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
