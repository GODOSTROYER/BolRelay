import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Box,
  Check,
  ChevronDown,
  Clock3,
  FileText,
  Hand,
  LoaderCircle,
  LockKeyhole,
  Mic,
  Square,
  Truck,
  UserRound,
} from 'lucide-react';
import { createReviewedHandover, draftInstructions, type InstructionDraft } from '../domain/draft';
import type { HandoverItem, HandoverState, Language } from '../domain/types';
import { useVoiceCapture, type CapturedAudio } from '../hooks/useVoiceCapture';
import { stopSpeechOutput } from '../hooks/useSpeechOutput';
import { conditionLabel, describeInstruction, ui, unitLabel } from '../lib/language';
import { Modal } from './Modal';
import { SpeakButton } from './SpeakButton';
import { LANGUAGE_LABELS } from './VoiceComposer';
import '../spoken-handover.css';

const reviewCopy = {
  'en-IN': {
    help: 'Check each item against the original words before creating the handover.',
    item: 'item',
    items: 'items',
    pending: 'Review required',
    reviewed: 'Reviewed',
    source: 'Original words',
    time: 'From',
    hold: 'Until',
    condition: 'When',
    owner: 'Responsible person',
    actions: { dispatch: 'Dispatch', hold: 'Hold', pack: 'Pack', collect: 'Collect' },
  },
  'hi-IN': {
    help: 'हैंडओवर बनाने से पहले हर सामान को मूल शब्दों से मिलाकर जाँचें।',
    item: 'सामान',
    items: 'सामान',
    pending: 'जाँच ज़रूरी है',
    reviewed: 'जाँचा गया',
    source: 'मूल शब्द',
    time: 'इस समय से:',
    hold: 'इस शर्त तक:',
    condition: 'इस शर्त पर:',
    owner: 'जिम्मेदार व्यक्ति',
    actions: { dispatch: 'भेजें', hold: 'रोकें', pack: 'पैक करें', collect: 'ले लें' },
  },
  'mr-IN': {
    help: 'हँडओव्हर तयार करण्यापूर्वी प्रत्येक वस्तू मूळ शब्दांशी पडताळून पाहा.',
    item: 'वस्तू',
    items: 'वस्तू',
    pending: 'तपासणी आवश्यक',
    reviewed: 'तपासले',
    source: 'मूळ शब्द',
    time: 'या वेळेपासून:',
    hold: 'या अटीपर्यंत:',
    condition: 'या अटीवर:',
    owner: 'जबाबदार व्यक्ती',
    actions: { dispatch: 'पाठवा', hold: 'थांबवा', pack: 'पॅक करा', collect: 'घ्या' },
  },
};

function reviewTime(value: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  return (
    String(hour % 12 || 12) +
    (match[2] === '00' ? '' : ':' + match[2]) +
    (hour < 12 ? ' AM' : ' PM')
  );
}

function DraftItemCard({ item, language }: { item: HandoverItem; language: Language }) {
  const copy = reviewCopy[language];
  const ActionIcon =
    item.action === 'dispatch'
      ? Truck
      : item.action === 'hold'
        ? LockKeyhole
        : item.action === 'collect'
          ? Hand
          : Box;
  return (
    <article className="spoken-review-item" data-action={item.action}>
      <div className="spoken-review-item-heading">
        <h3>{item.label}</h3>
        <span className="spoken-review-action">
          <ActionIcon size={15} aria-hidden="true" />
          {copy.actions[item.action]}
        </span>
      </div>
      <p className="spoken-review-quantity">
        <Box size={18} aria-hidden="true" />
        <strong>{item.quantity}</strong>
        <span>{unitLabel(item.unit, language, item.quantity)}</span>
      </p>
      {(item.notBefore || item.condition || item.owner) && (
        <div className="spoken-review-facts">
          {item.notBefore && (
            <p>
              <Clock3 size={15} aria-hidden="true" />
              <span>
                {copy.time} {reviewTime(item.notBefore)}
              </span>
            </p>
          )}
          {item.condition && (
            <p>
              <LockKeyhole size={15} aria-hidden="true" />
              <span>
                {item.action === 'hold' ? copy.hold : copy.condition}{' '}
                {conditionLabel(item.condition, language)}
              </span>
            </p>
          )}
          {item.owner && (
            <p>
              <UserRound size={15} aria-hidden="true" />
              <span>
                <span className="sr-only">{copy.owner}: </span>
                {item.owner}
              </span>
            </p>
          )}
        </div>
      )}
    </article>
  );
}

/** Typed text kept by the app while the dialog is closed (for example across a reload). */
export interface SpokenHandoverDraft {
  text: string;
  title: string;
  outgoingName: string;
  incomingName: string;
}

export function SpokenHandover({
  onClose,
  onManual,
  onCreate,
  initialLanguage = 'en-IN',
  initialDraft,
  onDraftChange,
}: {
  onClose: () => void;
  onManual: () => void;
  onCreate: (state: HandoverState, audio: CapturedAudio | null) => Promise<void>;
  initialLanguage?: Language;
  initialDraft?: SpokenHandoverDraft;
  onDraftChange?: (draft: SpokenHandoverDraft) => void;
}) {
  const [language, setLanguage] = useState<Language>(initialLanguage);
  const [text, setText] = useState(initialDraft?.text ?? '');
  const [audio, setAudio] = useState<CapturedAudio | null>(null);
  const [draft, setDraft] = useState<InstructionDraft | null>(null);
  const [title, setTitle] = useState(initialDraft?.title ?? '');
  const [outgoingName, setOutgoingName] = useState(initialDraft?.outgoingName ?? '');
  const [incomingName, setIncomingName] = useState(initialDraft?.incomingName ?? '');
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const errorNotice = useRef<HTMLParagraphElement>(null);
  const instructionInput = useRef<HTMLTextAreaElement>(null);
  const focusWordsAfterEdit = useRef(false);
  const voice = useVoiceCapture(
    language,
    setText,
    setAudio,
    `create:${language}:${draft ? 'review' : 'capture'}`,
  );
  useEffect(() => {
    onDraftChange?.({ text, title, outgoingName, incomingName });
  }, [onDraftChange, text, title, outgoingName, incomingName]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const backdrop = container.current?.closest<HTMLElement>('.modal-backdrop');
    if (!viewport || !backdrop) return;
    const fitViewport = () => {
      backdrop.style.setProperty('--spoken-viewport-height', viewport.height + 'px');
      backdrop.style.setProperty('--spoken-viewport-top', viewport.offsetTop + 'px');
    };
    fitViewport();
    viewport.addEventListener('resize', fitViewport);
    viewport.addEventListener('scroll', fitViewport);
    return () => {
      viewport.removeEventListener('resize', fitViewport);
      viewport.removeEventListener('scroll', fitViewport);
      backdrop.style.removeProperty('--spoken-viewport-height');
      backdrop.style.removeProperty('--spoken-viewport-top');
    };
  }, []);
  const valid = !!draft && !draft.problems.length && draft.items.length > 0;
  const reviewItems =
    draft?.items.map(
      (item) =>
        ({
          ...item,
          revision: 1,
          aliases: item.aliases ?? [],
          evidence: item.evidence ?? [],
        }) satisfies HandoverItem,
    ) ?? [];
  const proposed = reviewItems.map((item) => describeInstruction(item, language)).join('\n');
  const copy = reviewCopy[language];
  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
    if (valid) {
      // The successful review removes its trigger. Announce the new stage by
      // focusing the existing localized heading without adding a Tab stop.
      const heading = container.current
        ?.closest('[role="dialog"]')
        ?.querySelector<HTMLElement>('#dialog-title');
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    } else if (focusWordsAfterEdit.current) {
      // Only Edit words requests this focus move. Initial opening and language
      // selection retain the shared Modal's normal focus behavior.
      focusWordsAfterEdit.current = false;
      instructionInput.current?.focus({ preventScroll: true });
      instructionInput.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [valid]);
  useEffect(() => {
    if (error) errorNotice.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  return (
    <Modal
      title={ui(language, valid ? 'draftReview' : 'spokenDraft')}
      subtitle={valid ? copy.help : ui(language, 'draftHelp')}
      onClose={onClose}
      lang={language}
      wide
    >
      <div ref={container} className="spoken-handover" data-stage={valid ? 'review' : 'capture'}>
        <div ref={body} className="spoken-handover-body" data-testid="spoken-handover-body">
          <div className="draft-languages" role="group" aria-label="Handover language" lang="en">
            {(Object.keys(LANGUAGE_LABELS) as Language[]).map((value) => (
              <button
                type="button"
                key={value}
                lang={value}
                className={`button button-small ${value === language ? 'language-selected' : ''}`}
                aria-pressed={value === language}
                disabled={voice.busy || busy}
                onClick={() => {
                  setLanguage(value);
                  setDraft(null);
                  setReviewed(false);
                  setAudio(null);
                }}
              >
                {LANGUAGE_LABELS[value]}
              </button>
            ))}
          </div>
          {!valid ? (
            <>
              <label className="field" htmlFor="new-spoken-instructions">
                {ui(language, 'outgoing')}
                <textarea
                  ref={instructionInput}
                  id="new-spoken-instructions"
                  data-testid="new-spoken-instructions"
                  lang={language}
                  value={text}
                  disabled={voice.busy || busy}
                  rows={5}
                  maxLength={4000}
                  onChange={(event) => {
                    setText(event.target.value);
                    setDraft(null);
                    setAudio(null);
                  }}
                  placeholder={ui(language, 'draftPlaceholder')}
                />
              </label>
              {voice.interim && (
                <p className="interim" aria-live="polite">
                  {voice.interim}
                </p>
              )}
              {voice.error && (
                <p className="inline-error" role="status">
                  {language === 'en-IN' ? voice.error : ui(language, 'unavailable')}
                </p>
              )}
              {voice.finalizing && <p role="status">{ui(language, 'finishing')}</p>}
              {draft?.problems.length ? (
                <p className="inline-error" role="alert">
                  {ui(language, 'draftProblem')}
                </p>
              ) : null}
              <div className="composer-actions">
                <button
                  type="button"
                  className={`button ${!text.trim() || voice.busy ? 'button-primary' : ''} ${voice.recording ? 'button-recording' : ''}`}
                  disabled={!voice.canRecord || voice.starting || voice.finalizing || busy}
                  lang={language}
                  aria-label={
                    language === 'en-IN'
                      ? voice.recording
                        ? 'Stop new recording'
                        : 'Record new instructions'
                      : ui(
                          language,
                          voice.finalizing ? 'finishing' : voice.recording ? 'stop' : 'record',
                        )
                  }
                  onClick={() => {
                    if (voice.recording) voice.stop();
                    else {
                      stopSpeechOutput();
                      setAudio(null);
                      setDraft(null);
                      setReviewed(false);
                      void voice.start();
                    }
                  }}
                >
                  {voice.starting || voice.finalizing ? (
                    <LoaderCircle className="spin" size={18} />
                  ) : voice.recording ? (
                    <Square size={17} />
                  ) : (
                    <Mic size={20} />
                  )}
                  {ui(
                    language,
                    voice.finalizing ? 'finishing' : voice.recording ? 'stop' : 'record',
                  )}
                </button>
                <button
                  type="button"
                  className={`button ${text.trim() && !voice.busy ? 'button-primary' : ''}`}
                  data-testid="review-new-instructions"
                  disabled={!text.trim() || voice.busy || busy}
                  onClick={() => {
                    voice.cancel();
                    setReviewed(false);
                    setDraft(draftInstructions(text, language));
                  }}
                >
                  {ui(language, 'review')} <ArrowRight size={17} />
                </button>
              </div>
              <p className="capture-note">
                {ui(language, voice.canRecord ? 'captureNote' : 'unavailable')}
              </p>
            </>
          ) : (
            <>
              <div className="spoken-review-topline">
                <span>
                  {reviewItems.length} {reviewItems.length === 1 ? copy.item : copy.items}
                </span>
                <strong data-reviewed={reviewed} data-testid="spoken-review-status">
                  {reviewed ? <Check size={14} aria-hidden="true" /> : null}
                  {reviewed ? copy.reviewed : copy.pending}
                </strong>
              </div>
              <div className="spoken-draft-items" data-testid="spoken-draft-preview">
                {reviewItems.map((item) => (
                  <DraftItemCard key={item.id} item={item} language={language} />
                ))}
              </div>
              <div className="spoken-review-audio">
                <SpeakButton
                  text={proposed}
                  language={language}
                  contextKey={draft.parsed!.utteranceId}
                  label={ui(language, 'listenPlan')}
                  testId="listen-new-plan"
                  unavailable="note"
                />
              </div>
              <details className="spoken-review-source" data-testid="spoken-review-source">
                <summary>
                  <FileText size={17} aria-hidden="true" />
                  <span>{copy.source}</span>
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <blockquote lang={draft.language}>{draft.text}</blockquote>
                <p className="field-help">{ui(language, 'draftNames')}</p>
              </details>
              <label className="review-attestation">
                <input
                  type="checkbox"
                  checked={reviewed}
                  onChange={(event) => setReviewed(event.target.checked)}
                  data-testid="attest-new-instructions"
                />
                {ui(language, 'draftAttest')}
              </label>
              <details className="draft-metadata">
                <summary>{ui(language, 'optionalNames')}</summary>
                <label className="field">
                  {ui(language, 'title')}
                  <input
                    value={title}
                    maxLength={120}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </label>
                <div className="form-grid">
                  <label className="field">
                    {ui(language, 'sender')}
                    <input
                      value={outgoingName}
                      maxLength={60}
                      onChange={(event) => setOutgoingName(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    {ui(language, 'receiver')}
                    <input
                      value={incomingName}
                      maxLength={60}
                      onChange={(event) => setIncomingName(event.target.value)}
                    />
                  </label>
                </div>
              </details>
              {error && (
                <p ref={errorNotice} className="inline-error" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
        {valid ? (
          <div
            key="review-actions"
            className="modal-actions spoken-handover-footer"
            data-testid="spoken-handover-footer"
          >
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => {
                focusWordsAfterEdit.current = true;
                setDraft(null);
                setReviewed(false);
              }}
            >
              {ui(language, 'editWords')}
            </button>
            <button
              type="button"
              className="button button-primary"
              data-testid="create-spoken-handover"
              disabled={!reviewed || busy}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  const state = createReviewedHandover(draft, {
                    title:
                      title.trim() ||
                      draft.items
                        .map((item) => item.label)
                        .join(' · ')
                        .slice(0, 120),
                    outgoingName: outgoingName.trim() || ui(language, 'sender'),
                    incomingName: incomingName.trim() || ui(language, 'receiver'),
                  });
                  await onCreate(state, audio);
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : ui(language, 'draftProblem'));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? (
                <LoaderCircle className="spin" size={17} aria-hidden="true" />
              ) : (
                <Check size={17} aria-hidden="true" />
              )}
              {ui(language, 'create')}
            </button>
          </div>
        ) : (
          <div
            key="capture-actions"
            className="modal-actions spoken-handover-footer"
            data-testid="spoken-handover-footer"
          >
            <button
              type="button"
              className="text-button"
              disabled={voice.busy || busy}
              onClick={onManual}
            >
              {ui(language, 'manual')}
            </button>
            <button type="button" className="button" onClick={onClose}>
              {ui(language, 'cancel')}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
