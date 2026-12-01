import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, CircleHelp } from 'lucide-react';
import { clarificationAttempts, clarificationField } from '../domain/engine';
import type { HandoverState, ItemComparison, Language } from '../domain/types';
import { currentQuestion, describeInstruction, ui } from '../lib/language';
import { SpeakButton } from './SpeakButton';
import { LanguagePairNote } from './LanguagePairNote';

/** After this many unresolved answers to the same question, offer a way out instead of looping. */
const CLARIFICATION_ATTEMPT_LIMIT = 3;
const scrollMotion = (): ScrollBehavior =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
// Space to leave above a scrolled-to step, below a notification pinned to the top.
const topInset = () => {
  const element = document.querySelector('.toast');
  if (!element || !['fixed', 'sticky'].includes(getComputedStyle(element).position)) return 12;
  const toast = element.getBoundingClientRect();
  return toast.bottom > 0 && toast.top < window.innerHeight / 2 ? toast.bottom + 8 : 12;
};

export function RecipientGuide({
  state,
  comparisons,
  language,
  scope,
  onClarify,
  onConfirm,
  onReview,
  busy = false,
}: {
  state: HandoverState;
  comparisons: ItemComparison[];
  language: Language;
  scope: string | null;
  onClarify: (id: string) => void;
  onConfirm: (id: string) => void;
  onReview?: () => void;
  busy?: boolean;
}) {
  const heard = state.utterances.some((utterance) => utterance.role === 'incoming');
  const current =
    comparisons.find((result) => result.itemId === scope) ??
    comparisons.find((result) => result.stale || result.status !== 'agreement') ??
    comparisons.find((result) => !result.confirmed);
  const item = state.items.find((entry) => entry.id === current?.itemId);
  const complete = comparisons.length > 0 && comparisons.every((result) => result.confirmed);
  const field = current && clarificationField(current);
  // A repeated question is reworded; a bare "yes" is told it cannot answer it; wording a
  // short answer cannot resolve asks for the whole item again.
  const { attempts } = item && field ? clarificationAttempts(state, item.id) : { attempts: 0 };
  const question =
    item && current
      ? currentQuestion(state, item, current, language)
      : ui(language, 'readyToSpeak');
  const contextKey = `${state.id}:${language}:${item?.id ?? 'full'}:${item?.revision ?? 0}:${attempts}`;
  const change =
    item && current?.stale
      ? [...state.events]
          .reverse()
          .find((event) => event.type === 'item-revised' && event.itemIds.includes(item.id))
      : undefined;
  const before = change?.before?.find((previous) => previous.id === item?.id);
  const answering = !!scope && scope === item?.id;
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);
  const instructionScrollFrame = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (instructionScrollFrame.current !== null)
        window.cancelAnimationFrame(instructionScrollFrame.current);
    },
    [],
  );
  const keepReadablePlanInView = (details: HTMLDetailsElement) => {
    if (instructionScrollFrame.current !== null)
      window.cancelAnimationFrame(instructionScrollFrame.current);
    instructionScrollFrame.current = null;
    if (!details.open || !window.matchMedia?.('(max-width: 760px)').matches) return;
    instructionScrollFrame.current = window.requestAnimationFrame(() => {
      instructionScrollFrame.current = null;
      if (
        !details.isConnected ||
        !details.open ||
        !window.matchMedia?.('(max-width: 760px)').matches
      )
        return;
      const check = sectionRef.current
        ?.closest('.conversation-column')
        ?.querySelector<HTMLButtonElement>('[data-testid="check-readback"]');
      if (!check) return;
      const instructions = details.getBoundingClientRect();
      const action = check.getBoundingClientRect();
      if (!instructions.width || !instructions.height || !action.width || !action.height) return;
      // Include the summary and every instruction, not just the last list item.
      // Leave focus on the summary, and leave long plans at their reading position.
      const top = Math.min(instructions.top, action.top);
      const bottom = Math.max(instructions.bottom, action.bottom);
      const inset = topInset();
      if (bottom - top > window.innerHeight - inset) return;
      const shift =
        bottom > window.innerHeight
          ? Math.ceil(bottom - window.innerHeight)
          : top < inset
            ? Math.floor(top - inset)
            : 0;
      if (shift) window.scrollBy({ top: shift, behavior: scrollMotion() });
    });
  };
  // After a read-back, confirmation or instruction change, bring the new step
  // into view and move focus to its heading instead of leaving the worker at
  // the bottom of the page beside the composer they just used.
  const stepKey = [
    complete,
    heard,
    current?.itemId,
    current?.status,
    current?.stale,
    current?.confirmed,
    item?.revision,
    state.utterances.length,
  ].join(':');
  const previousStep = useRef({ id: state.id, key: stepKey });
  // The heading text often stays the same ("The stated actions match the plan"), so
  // a polite status also says what was confirmed and which item and question follow.
  const confirmedIds = comparisons.filter((result) => result.confirmed).map((r) => r.itemId);
  const previousConfirmed = useRef(confirmedIds);
  const [announcement, setAnnouncement] = useState('');
  const prompt =
    complete || !heard || !item || !current
      ? ''
      : current.status === 'agreement' && !current.stale
        ? `${item.label}. ${ui(language, 'matchedTitle')}. ${describeInstruction(item, language)}`
        : question;
  useEffect(() => {
    const previous = previousStep.current;
    previousStep.current = { id: state.id, key: stepKey };
    const newlyConfirmed = confirmedIds.filter((id) => !previousConfirmed.current.includes(id));
    previousConfirmed.current = confirmedIds;
    if (previous.id !== state.id || previous.key === stepKey) return;
    const confirmedLabels = newlyConfirmed
      .map((id) => state.items.find((entry) => entry.id === id)?.label)
      .filter(Boolean)
      .join(', ');
    const message = [
      confirmedLabels && `${ui(language, 'confirmed')}: ${confirmedLabels}.`,
      complete
        ? ui(language, 'completeTitle')
        : prompt && (confirmedLabels ? `${ui(language, 'nextItem')}: ${prompt}` : prompt),
    ]
      .filter(Boolean)
      .join(' ');
    // A repeated, identical question is still announced again.
    setAnnouncement((before) => (before === message ? `${message}\u00a0` : message));
    const section = sectionRef.current;
    if (!section) return;
    const top = section.getBoundingClientRect().top;
    const inset = topInset();
    if (top < inset || top > window.innerHeight / 3)
      window.scrollBy({ top: top - inset, behavior: scrollMotion() });
    headingRef.current?.focus({ preventScroll: true });
  }, [state.id, stepKey]);
  // When the view opens on an open item, show the whole current card. When the
  // worker starts answering a clarification, keep its question above the field.
  const shown = useRef(false);
  useEffect(() => {
    const opening = !shown.current;
    if (!opening && !answering) return;
    const viewport = window.visualViewport;
    const keyboardInset = () =>
      Math.max(
        0,
        parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue('--keyboard-inset'),
        ) || 0,
        viewport ? window.innerHeight - viewport.height - viewport.offsetTop : 0,
      );
    const keepCurrentVisible = (fromFieldFocus = false) => {
      shown.current = true;
      const anchor = currentRef.current?.getBoundingClientRect();
      if (!anchor?.width || !anchor.height) return;
      const showAnswer = answering && (!opening || fromFieldFocus);
      const fieldElement = showAnswer ? document.getElementById('incoming-transcript') : null;
      const field = fieldElement?.getBoundingClientRect();
      const barElement = fieldElement?.closest('.composer')?.querySelector('.composer-actions');
      const bar = barElement?.getBoundingClientRect().height ?? 0;
      const inset = topInset();
      const keyboard = keyboardInset();
      if (field && keyboard > 0 && document.activeElement === fieldElement) {
        // The question beside the textarea is the useful context while typing.
        // Reserve the actual action bar and its spacing above the keyboard.
        const question = document
          .getElementById('incoming-scope-question')
          ?.getBoundingClientRect();
        const gap = barElement ? parseFloat(getComputedStyle(barElement).marginTop) || 0 : 0;
        const room = window.innerHeight - keyboard - bar - gap;
        const top =
          question && field.bottom - question.top <= room - inset ? question.top : field.top;
        const shift =
          field.bottom > room
            ? Math.ceil(field.bottom - room)
            : Math.min(0, Math.floor(top - inset));
        // Also stop an earlier animated step scroll when no further movement is
        // needed, so it cannot later slide the field behind the pinned actions.
        window.scrollBy({ top: shift, behavior: 'auto' });
        return;
      }
      if (field) {
        // Normal-flow actions travel with the field. Measure the complete
        // question-to-Check span instead of reserving a former sticky bar or
        // including the older change receipt above the question.
        const question = currentRef.current
          ?.querySelector('.guide-question')
          ?.getBoundingClientRect();
        const nearbyQuestion = document
          .getElementById('incoming-scope-question')
          ?.getBoundingClientRect();
        const action = fieldElement
          ?.closest('.composer')
          ?.querySelector('[data-testid="check-readback"]')
          ?.getBoundingClientRect();
        const bottom = Math.max(field.bottom, action?.bottom ?? field.bottom);
        const room = window.innerHeight - 12;
        let top = question?.top ?? nearbyQuestion?.top ?? field.top;
        // If a long translated question cannot share a screen with the field,
        // keep its repeated question beside the field and the real next action.
        if (bottom - top > room - inset) top = nearbyQuestion?.top ?? field.top;
        if (bottom - top > room - inset) top = field.top;
        const shift =
          bottom > room ? Math.ceil(bottom - room) : top < inset ? Math.floor(top - inset) : 0;
        // Focus may have started scrollIntoView already. Cancel that movement
        // even when this span is visible, so it cannot later hide the question.
        window.scrollBy({ top: shift, behavior: 'auto' });
        return;
      }
      const room = window.innerHeight - 12;
      const bottom = anchor.bottom;
      if (opening && anchor.top >= inset && bottom <= room) return;
      const shift = bottom - anchor.top + inset <= room ? anchor.top - inset : bottom - room;
      if (Math.abs(shift) > 4) window.scrollBy({ top: shift, behavior: scrollMotion() });
    };
    const timer = window.setTimeout(() => keepCurrentVisible(), 0);
    let frame: number | null = null;
    const scheduleForFocusedAnswer = () => {
      if (!answering || document.activeElement !== document.getElementById('incoming-transcript'))
        return;
      window.clearTimeout(timer);
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = null;
        keepCurrentVisible(true);
      });
    };
    // A released item can already be the clarification target when this view
    // opens. Refocusing its answer must work even though the scope has not changed.
    document.addEventListener('focusin', scheduleForFocusedAnswer);
    viewport?.addEventListener('resize', scheduleForFocusedAnswer);
    return () => {
      window.clearTimeout(timer);
      if (frame !== null) window.cancelAnimationFrame(frame);
      document.removeEventListener('focusin', scheduleForFocusedAnswer);
      viewport?.removeEventListener('resize', scheduleForFocusedAnswer);
    };
  }, [answering, item?.id]);
  return (
    <section
      ref={sectionRef}
      className={`recipient-guide ${complete ? 'is-complete' : ''}`}
      aria-label={ui(language, 'workerView')}
      data-testid="recipient-guide"
      lang={language}
    >
      <div className="guide-heading">
        {complete ? <Check size={23} /> : <CircleHelp size={23} />}
        <h2 ref={headingRef} tabIndex={-1}>
          {ui(
            language,
            complete
              ? 'completeTitle'
              : !heard
                ? 'readyToSpeak'
                : current?.status === 'agreement' && !current.stale
                  ? 'matchedTitle'
                  : 'clarifyTitle',
          )}
        </h2>
      </div>
      <SpeakButton
        language={language}
        text={state.items.map((entry) => describeInstruction(entry, language)).join('\n')}
        contextKey={`${state.id}:${state.updatedAt}:plan`}
        label={ui(language, 'listenPlan')}
        testId="listen-current-plan"
        unavailable="note"
      />
      <details
        className="guide-instructions"
        data-testid="read-current-instructions"
        key={`${state.id}:${language}`}
        onToggle={(event) => keepReadablePlanInView(event.currentTarget)}
      >
        <summary>{ui(language, 'readPlan')}</summary>
        <ul>
          {state.items.map((entry) => (
            <li key={entry.id}>{describeInstruction(entry, language)}</li>
          ))}
        </ul>
      </details>
      {!complete && heard && item && current && (
        <div className="guide-current" ref={currentRef}>
          <strong>{item.label}</strong>
          {change && before && (
            <div className="change-receipt" data-testid="change-receipt">
              <span>
                {ui(language, 'updated')} · {state.outgoingName}
              </span>
              <p>
                <s>{describeInstruction(before, language)}</s>
              </p>
              <p>{describeInstruction(item, language)}</p>
            </div>
          )}
          {current.status === 'agreement' && !current.stale ? (
            <>
              <p>{describeInstruction(item, language)}</p>
              <button
                className="button button-primary"
                type="button"
                disabled={busy}
                data-testid="guide-confirm"
                onClick={() => onConfirm(item.id)}
              >
                <Check size={16} />
                {ui(language, 'confirm')} · {item.label}
              </button>
            </>
          ) : (
            <>
              <p className="guide-question" data-attempts={attempts}>
                {question}
              </p>
              {attempts >= CLARIFICATION_ATTEMPT_LIMIT && (
                <p className="field-help" role="status" data-testid="clarification-escape">
                  {ui(language, 'stillUnclear')}
                </p>
              )}
              <div className="guide-actions">
                <SpeakButton
                  text={question}
                  language={language}
                  contextKey={contextKey}
                  label={ui(language, 'listenQuestion')}
                  testId="listen-clarification"
                  unavailable="omit"
                />
                <button
                  className="button button-small"
                  type="button"
                  disabled={busy}
                  data-testid="guide-clarify"
                  onClick={() => onClarify(item.id)}
                >
                  {ui(language, 'clarify')}
                  <ArrowRight size={16} />
                </button>
                {attempts >= CLARIFICATION_ATTEMPT_LIMIT && onReview && (
                  <button
                    className="button button-small"
                    type="button"
                    data-testid="guide-review-board"
                    onClick={onReview}
                  >
                    {ui(language, 'reviewOnBoard')}
                  </button>
                )}
              </div>
            </>
          )}
          <LanguagePairNote state={state} itemIds={[item.id]} language={language} />
        </div>
      )}
      <p className="field-help">
        {ui(language, complete ? 'completeHelp' : scope ? 'targetedCheck' : 'fullCheck')}
      </p>
      {complete && <p className="field-help">{ui(language, 'meaning')}</p>}
      <p className="sr-only" role="status" aria-atomic="true" data-testid="guide-announcement">
        {announcement}
      </p>
    </section>
  );
}
