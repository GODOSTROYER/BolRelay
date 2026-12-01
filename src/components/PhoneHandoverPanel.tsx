import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Box,
  Check,
  ChevronDown,
  Clock3,
  FileText,
  Info,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  MessageSquare,
  Phone,
  PhoneIncoming,
  PhoneOff,
  Plus,
  RefreshCw,
  Truck,
  UserRound,
} from 'lucide-react';
import { compareHandover, pendingSourceReviewItemIds } from '../domain';
import type { HandoverItem, HandoverState, Language, WorkAction } from '../domain/types';
import { clarificationQuestion, describeInstruction, unitLabel } from '../lib/language';
import {
  createPhoneSession,
  endPhoneCall,
  getPhoneCapabilities,
  getPhoneSession,
  PhoneApiError,
  preparePhoneInbound,
  publishPhoneInstructions,
  startPhoneCall,
  type AvailablePhoneCapabilities,
  type PhoneSessionAccess,
} from '../lib/phoneApi';
import { Rehearsal } from '../phone/rehearsal';
import { instructionKey, type PhoneMode, type PhoneSession, type PhoneTurn } from '../phone/types';
import '../phone/phone.css';

const STORAGE_PREFIX = 'vakya.phone-session.v1:';
interface SessionAccess extends PhoneSessionAccess {
  mode: PhoneMode;
}
interface SavedSession extends SessionAccess {
  handoverId: string;
  boardUpdatedAt: string;
}
function savedSession(handoverId: string): SavedSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_PREFIX + handoverId);
    if (!raw) return null;
    const value = JSON.parse(raw);
    return value?.handoverId === handoverId &&
      typeof value.id === 'string' &&
      typeof value.accessKey === 'string' &&
      typeof value.boardUpdatedAt === 'string'
      ? { ...value, mode: value.mode === 'rehearsal' ? 'rehearsal' : 'live' }
      : null;
  } catch {
    return null;
  }
}

const languageNames = { 'en-IN': 'English', 'hi-IN': 'Hindi', 'mr-IN': 'Marathi' };
const outcomes = {
  pending: 'Waiting for an explanation',
  'needs-clarification': 'Clarification needed',
  'awaiting-confirmation': 'Explanation matches · confirmation needed',
  confirmed: 'Explanation matched and confirmed',
};
const liveStatuses = {
  ready: 'Ready for a call',
  calling: 'Calling receiver',
  connected: 'Call connected',
  ended: 'Call ended',
  failed: 'Call failed',
};
const sourceNames: Record<PhoneTurn['source'], string> = {
  system: 'Agent prompt',
  rehearsal: 'Typed rehearsal · no audio',
  'phone-asr': 'Original recognized words',
};
const NOT_KEPT = 'The session works now, but this browser cannot keep it after a reload.';
const SESSION_LOST = 'This phone session is no longer available. Start a new session to continue.';
const REHEARSAL_LOST = 'This rehearsal could not be restored. Start a new session to continue.';
const errorMessage = (cause: unknown) =>
  cause instanceof Error ? cause.message : 'The phone request did not finish.';

const actionNames: Record<Language, Record<WorkAction, string>> = {
  'en-IN': { dispatch: 'Dispatch', hold: 'Hold', pack: 'Pack', collect: 'Collect' },
  'hi-IN': { dispatch: 'भेजें', hold: 'रोकें', pack: 'पैक करें', collect: 'ले लें' },
  'mr-IN': { dispatch: 'पाठवा', hold: 'थांबवा', pack: 'पॅक करा', collect: 'घ्या' },
};

const rehearsalInstructions = {
  'en-IN': {
    explain: 'Type the complete plan in your own words, including quantities, times, and holds.',
    confirm: 'Your explanation matches. Type “confirm handover” to acknowledge this version.',
  },
  'hi-IN': {
    explain: 'मात्रा, समय और रोके गए काम सहित पूरी योजना अपने शब्दों में लिखें।',
    confirm: 'आपकी योजना मेल खाती है। इस संस्करण की पुष्टि के लिए “हैंडओवर की पुष्टि करें” लिखें।',
  },
  'mr-IN': {
    explain: 'संख्या, वेळ आणि थांबवलेली कामे यांसह संपूर्ण योजना तुमच्या शब्दांत लिहा.',
    confirm: 'तुमची योजना जुळते. या आवृत्तीची पुष्टी करण्यासाठी “हँडओव्हरची पुष्टी करा” लिहा.',
  },
} satisfies Record<Language, { explain: string; confirm: string }>;

function planTime(value: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  return (
    String(hour % 12 || 12) +
    (match[2] === '00' ? '' : ':' + match[2]) +
    (hour < 12 ? ' AM' : ' PM')
  );
}

function PhoneInstruction({ item, language }: { item: HandoverItem; language: Language }) {
  const ActionIcon =
    item.action === 'hold' ? LockKeyhole : item.action === 'dispatch' ? Truck : Box;
  const labels = {
    'en-IN': { time: 'At or after', hold: 'Until', condition: 'When' },
    'hi-IN': { time: 'इस समय या बाद में:', hold: 'इस शर्त तक:', condition: 'इस शर्त पर:' },
    'mr-IN': { time: 'या वेळेला किंवा नंतर:', hold: 'या अटीपर्यंत:', condition: 'या अटीवर:' },
  }[language];
  return (
    <div className="phone-instruction" lang={language}>
      <Box className="phone-item-icon" size={22} aria-hidden="true" />
      <div className="phone-item-content">
        <h4>{item.label}</h4>
        <div className="phone-item-facts">
          <span>
            <Box size={14} aria-hidden="true" />
            {item.quantity} {unitLabel(item.unit, language, item.quantity)}
          </span>
          <span>
            <ActionIcon size={14} aria-hidden="true" />
            {actionNames[language][item.action]}
          </span>
        </div>
        {item.notBefore && (
          <p className="phone-item-detail">
            <Clock3 size={14} aria-hidden="true" />
            <span>
              {labels.time} {planTime(item.notBefore)}
            </span>
          </p>
        )}
        {item.condition && (
          <p className="phone-item-detail">
            <LockKeyhole size={14} aria-hidden="true" />
            <span>
              {item.action === 'hold' ? labels.hold : labels.condition} {item.condition}
            </span>
          </p>
        )}
        {item.owner && (
          <p className="phone-item-detail">
            <UserRound size={14} aria-hidden="true" />
            <span>{item.owner}</span>
          </p>
        )}
      </div>
    </div>
  );
}

export function PhoneHandoverPanel({
  state,
  onApply,
  disabled = false,
}: {
  state: HandoverState;
  onApply: (snapshot: HandoverState, sourceInstructionKey: string) => boolean;
  disabled?: boolean;
}) {
  const [saved] = useState(() => savedSession(state.id));
  const [rehearsal] = useState(() => new Rehearsal(state.id));
  const [restored] = useState(() =>
    saved?.mode === 'rehearsal' ? (rehearsal.store.get(saved.id) ?? null) : null,
  );
  const [access, setAccess] = useState<SessionAccess | null>(saved);
  const [session, setSession] = useState<PhoneSession | null>(restored);
  const [boardUpdatedAt, setBoardUpdatedAt] = useState(saved?.boardUpdatedAt ?? '');
  const [capabilities, setCapabilities] = useState<AvailablePhoneCapabilities | null>(null);
  const [mode, setMode] = useState<PhoneMode>('rehearsal');
  const [approved, setApproved] = useState(false);
  const [token, setToken] = useState('');
  const [to, setTo] = useState('');
  const [consent, setConsent] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(saved?.mode === 'live');
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  // A lost session cannot accept replies or calls. Its last result stays readable.
  const [lost, setLost] = useState(saved?.mode === 'rehearsal' && !restored ? REHEARSAL_LOST : '');
  const [notice, setNotice] = useState('');
  const [appliedResult, setAppliedResult] = useState<string | null>(null);
  const [inbound, setInbound] = useState<{ answerUrl: string; method: 'POST' } | null>(null);
  const [planExpanded, setPlanExpanded] = useState(
    () => typeof window === 'undefined' || window.matchMedia('(min-width: 900px)').matches,
  );
  const mounted = useRef(true);
  const nextReplyRef = useRef<HTMLParagraphElement>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusAfterAction = useRef<'reply' | 'review' | null>(null);
  const busyRef = useRef(false);
  const operationEpoch = useRef(0);
  const sessionRef = useRef(session);
  const liveRequest = useRef<{ to: string; requestId: string } | null>(null);
  const turnRequest = useRef<{ text: string; utteranceId: string; version: number } | null>(null);
  const currentKey = instructionKey(state);
  const stale = !!session && session.sourceInstructionKey !== currentKey;
  const localWorkChanged = !!session && !!boardUpdatedAt && state.updatedAt !== boardUpdatedAt;
  const reviewNeeded = pendingSourceReviewItemIds(state).length > 0;
  const planSizeInvalid = state.items.length < 1 || state.items.length > 3;
  const callInProgress =
    session?.mode === 'live' && ['calling', 'connected'].includes(session.status);
  const comparisons = useMemo(() => (session ? compareHandover(session.state) : []), [session]);
  const sessionMode = session?.mode ?? mode;
  const resultKey = session
    ? `${session.id}:${session.state.updatedAt}:${session.turns.filter((turn) => turn.role === 'worker').at(-1)?.id ?? ''}:${session.outcome}`
    : '';
  const needsToken = sessionMode === 'live' && capabilities?.requiresToken;
  const canControl = !disabled && !busy && !loading;
  const speechProviderName =
    capabilities?.speechProvider === 'gnani'
      ? 'Gnani'
      : capabilities?.speechProvider === 'sarvam'
        ? 'Sarvam'
        : 'Unavailable';
  const latestReply = session?.turns.filter((turn) => turn.role === 'worker').at(-1);
  const hasCurrentReply = !!session?.turns.some(
    (turn) => turn.role === 'worker' && turn.version === session.version,
  );
  const reviewed = !!session && !stale && !localWorkChanged;
  const explained = reviewed && session.outcome === 'confirmed';
  const applied = reviewed && appliedResult === resultKey;
  const activeStep = !reviewed ? 0 : explained ? 2 : 1;
  const taskError = error || session?.lastError;
  // A new session's prompt includes the whole published plan. Keep its exact
  // wording available, while showing the actual trailing question beside the reply.
  const lastInstruction = session?.state.items.at(-1);
  const finalInstruction =
    lastInstruction && session ? describeInstruction(lastInstruction, session.language) : '';
  const instructionEnd =
    finalInstruction && session?.outcome === 'pending'
      ? session.currentPrompt.lastIndexOf(finalInstruction)
      : -1;
  const promptExcerpt =
    session && instructionEnd >= 0
      ? session.currentPrompt.slice(instructionEnd + finalInstruction.length).trim() ||
        session.currentPrompt
      : (session?.currentPrompt ?? '');
  // The rehearsal has a text field, not phone controls. This is interface
  // guidance; the complete original agent prompt remains available below.
  const unresolvedCheck = comparisons.find((check) => check.status !== 'agreement' || check.stale);
  const unresolvedItem = session?.state.items.find((item) => item.id === unresolvedCheck?.itemId);
  const displayedPrompt =
    session?.mode !== 'rehearsal'
      ? promptExcerpt
      : session.outcome === 'pending'
        ? rehearsalInstructions[session.language].explain
        : session.outcome === 'awaiting-confirmation'
          ? rehearsalInstructions[session.language].confirm
          : session.outcome === 'needs-clarification'
            ? [
                unresolvedItem && unresolvedCheck
                  ? clarificationQuestion(unresolvedItem, unresolvedCheck, session.language, 'text')
                  : '',
                rehearsalInstructions[session.language].explain,
              ]
                .filter(Boolean)
                .join(' ')
            : promptExcerpt;
  const showNextAction = !!(
    lost ||
    stale ||
    localWorkChanged ||
    pollError ||
    session?.outcome === 'confirmed' ||
    session?.status === 'failed' ||
    session?.status === 'ended' ||
    (session?.mode === 'live' && ['ready', 'calling'].includes(session.status))
  );
  const nextAction = lost
    ? 'The last result is shown below. Start a new session to continue.'
    : stale
      ? 'Review and publish the updated instructions before continuing.'
      : localWorkChanged
        ? 'Start a new session from the latest board before applying a result.'
        : pollError
          ? 'Wait for session updates to resume before applying this result.'
          : session?.outcome === 'confirmed'
            ? appliedResult === resultKey
              ? 'This check is applied. Return to the handover board to review it.'
              : 'Review the checked plan, then apply this result to the handover board.'
            : session?.status === 'failed'
              ? 'Review the error before starting another call or rehearsal.'
              : session?.status === 'ended'
                ? 'This session ended without a confirmed plan. Start again when ready.'
                : session?.mode === 'live' && session.status === 'ready'
                  ? 'Enter the expected receiver’s number and consent, then start the call.'
                  : session?.status === 'calling'
                    ? 'Waiting for the receiver to answer. The call has not connected yet.'
                    : session?.outcome === 'awaiting-confirmation'
                      ? 'The receiver must give the explicit confirmation requested below.'
                      : 'Explain the complete short plan, including quantities, timing and holds.';

  const accept = useCallback(
    (next: PhoneSession) => {
      if (!mounted.current) return;
      if (next.state.id !== state.id) {
        setError('The phone service returned a different handover. Its result was not loaded.');
        return;
      }
      const current = sessionRef.current;
      if (
        current &&
        current.id === next.id &&
        (next.version < current.version ||
          (next.version === current.version && next.updatedAt < current.updatedAt))
      )
        return;
      sessionRef.current = next;
      setSession(next);
      setMode(next.mode);
    },
    [state.id],
  );

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void getPhoneCapabilities(controller.signal)
      .then((value) => {
        if (mounted.current) setCapabilities(value);
      })
      .catch(() => {});
    return () => {
      mounted.current = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    setApproved(false);
  }, [currentKey]);

  useEffect(() => {
    if (busy || !focusAfterAction.current) return;
    const target =
      focusAfterAction.current === 'reply' ? nextReplyRef.current : reviewHeadingRef.current;
    focusAfterAction.current = null;
    // Only an explicit action moves focus. Polling or returning a hidden
    // channel never takes focus away from the person's current task.
    if (!target || target.closest('[hidden]')) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }, [busy, access, session]);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 900px)');
    const updateDisclosure = () => setPlanExpanded(desktop.matches);
    desktop.addEventListener('change', updateDisclosure);
    return () => desktop.removeEventListener('change', updateDisclosure);
  }, []);

  useEffect(() => {
    // Typed rehearsal has no server session, so there is nothing to poll.
    if (access?.mode !== 'live') return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const poll = async () => {
      if (stopped) return;
      if (!busyRef.current) {
        const startedDuring = operationEpoch.current;
        try {
          const next = await getPhoneSession(access, controller.signal);
          if (stopped) return;
          if (startedDuring !== operationEpoch.current) {
            timer = setTimeout(poll, 2500);
            return;
          }
          // A rehearsal saved by an earlier release lived on the server. It cannot continue here.
          if (next.mode !== 'live') throw new PhoneApiError(SESSION_LOST, 410);
          accept(next);
          setPollError('');
          setLost('');
        } catch (cause) {
          if (stopped) return;
          if (cause instanceof PhoneApiError && [401, 403, 404, 410].includes(cause.status)) {
            setPollError('');
            setLost(SESSION_LOST);
          } else setPollError('Updates paused. The last result is shown; it may be out of date.');
        } finally {
          if (!stopped) setLoading(false);
        }
      }
      if (!stopped) timer = setTimeout(poll, 2500);
    };
    void poll();
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [access, accept]);

  /** Returns false when a reload would lose this session. */
  const remember = (nextAccess: SessionAccess, updatedAt: string): boolean => {
    setBoardUpdatedAt(updatedAt);
    try {
      sessionStorage.setItem(
        STORAGE_PREFIX + state.id,
        JSON.stringify({
          ...nextAccess,
          handoverId: state.id,
          boardUpdatedAt: updatedAt,
        } satisfies SavedSession),
      );
      return nextAccess.mode === 'live' || rehearsal.store.survivesReload;
    } catch {
      return false;
    }
  };

  const run = async (action: () => Promise<void>) => {
    if (busyRef.current || disabled) return;
    busyRef.current = true;
    operationEpoch.current++;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (cause) {
      if (!mounted.current) return;
      // A 401 here may only mean a wrong operator token; the next update decides that case.
      if (access && cause instanceof PhoneApiError && [404, 410].includes(cause.status))
        setLost(SESSION_LOST);
      else setError(errorMessage(cause));
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const publish = () =>
    run(async () => {
      const source = state;
      if (access && session) {
        const next =
          access.mode === 'rehearsal'
            ? rehearsal.update(access.id, source, session.version)
            : await publishPhoneInstructions(access, source, session.version, token);
        if (!mounted.current) return;
        accept(next);
        setNotice(
          remember(access, source.updatedAt)
            ? 'Updated instructions shared. The receiver must explain the whole current plan again.'
            : NOT_KEPT,
        );
      } else {
        const created =
          mode === 'rehearsal'
            ? rehearsal.create(source, 'rehearsal')
            : await createPhoneSession(source, token);
        if (!mounted.current) return;
        const nextAccess = { id: created.session.id, accessKey: created.accessKey, mode };
        accept(created.session);
        setAccess(nextAccess);
        setNotice(
          !remember(nextAccess, source.updatedAt)
            ? NOT_KEPT
            : mode === 'live'
              ? 'Instructions shared. No call has been placed.'
              : 'Rehearsal ready. No phone call is placed.',
        );
      }
      setApproved(false);
      setText('');
      setInbound(null);
      setAppliedResult(null);
      liveRequest.current = null;
      turnRequest.current = null;
      focusAfterAction.current = 'reply';
    });

  const forget = () => {
    if ((callInProgress && !lost) || busy) return;
    operationEpoch.current++;
    rehearsal.store.clear();
    try {
      sessionStorage.removeItem(STORAGE_PREFIX + state.id);
    } catch {
      /* Memory still clears. */
    }
    setAccess(null);
    sessionRef.current = null;
    setSession(null);
    setBoardUpdatedAt('');
    setInbound(null);
    setAppliedResult(null);
    setApproved(false);
    setText('');
    setError('');
    setPollError('');
    setLost('');
    turnRequest.current = null;
    liveRequest.current = null;
    setNotice('Ready for a new session. No call has been placed.');
    focusAfterAction.current = 'review';
  };

  const tokenField = needsToken ? (
    <label className="field phone-token">
      Phone service access token
      <input
        type="password"
        autoComplete="off"
        value={token}
        onChange={(event) => setToken(event.target.value)}
        placeholder="Enter the deployment access token"
        data-testid="phone-access-token"
      />
      <span className="phone-note">Kept only while this workspace is open.</span>
    </label>
  ) : null;

  const requestError = taskError ? (
    <div className="phone-error" role="alert" data-testid="phone-request-error">
      <AlertCircle size={18} aria-hidden="true" />
      <p>{taskError}</p>
    </div>
  ) : null;

  const sessionDetails = (
    <details className="phone-details">
      <summary>
        <Info size={17} aria-hidden="true" />
        <span>{sessionMode === 'rehearsal' ? 'Rehearsal details' : 'Call & privacy details'}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div>
        {sessionMode === 'rehearsal' ? (
          <p>
            Typed replies test the conversation checks. No phone call is placed and no audio is
            captured. This does not test a phone line, speech recognition, or audio quality.
          </p>
        ) : (
          <p>
            Calling requires a separate action and the receiver’s consent. Provider keys stay on the
            server; the access token stays only in this open workspace.
          </p>
        )}
        <p>An explanation match does not prove understanding, identity, or completed work.</p>
        {capabilities && !capabilities.liveConfigured && (
          <p className="phone-availability" data-testid="phone-availability">
            {capabilities.available
              ? 'Typed rehearsal is available without keys. Live calling: key not set.'
              : capabilities.reason}
          </p>
        )}
      </div>
    </details>
  );

  return (
    <section className="phone-panel" aria-labelledby="phone-heading" data-testid="phone-panel">
      <div className="phone-heading-row">
        <div className="phone-heading">
          <Phone size={24} aria-hidden="true" />
          <h2 id="phone-heading">Phone handover</h2>
          <span
            className={
              'phone-mode ' +
              (session?.mode === 'live' && session.status === 'connected' ? 'is-connected' : '')
            }
            data-testid="phone-mode"
          >
            {sessionMode === 'live' ? 'Live phone · Vobiz' : 'Rehearsal · no phone call'}
          </span>
        </div>
        <div className="phone-provider-strip" aria-label="Current phone service configuration">
          <span className="phone-provider-name">
            <Layers3 size={16} aria-hidden="true" />
            Vobiz <span aria-hidden="true">·</span>
            <strong data-testid="phone-speech-provider">{speechProviderName}</strong>
          </span>
          <span className="phone-readiness" data-testid="phone-readiness">
            <Info size={15} aria-hidden="true" />
            {!capabilities
              ? 'Checking configuration…'
              : !capabilities.available
                ? 'Live calling unavailable'
                : capabilities.liveConfigured
                  ? 'Server configured'
                  : 'Live calling: key not set'}
          </span>
        </div>
      </div>

      <ol
        className="phone-progress"
        aria-label="Phone handover progress"
        data-testid="phone-progress"
      >
        {[
          {
            title: 'Review plan',
            complete: reviewed,
            detail: reviewed ? 'Reviewed' : 'In progress',
          },
          {
            title: 'Explain',
            complete: explained,
            detail: explained ? 'Confirmed' : reviewed ? 'In progress' : 'Next',
          },
          {
            title: 'Apply',
            complete: applied && explained,
            detail: applied
              ? explained
                ? 'Applied'
                : 'Check saved'
              : explained
                ? 'Ready'
                : 'Pending',
          },
        ].map((step, index) => (
          <li
            key={step.title}
            className={
              (step.complete ? 'is-complete ' : '') + (index === activeStep ? 'is-current' : '')
            }
            aria-current={index === activeStep && !(applied && explained) ? 'step' : undefined}
          >
            <span className="phone-progress-number" aria-hidden="true">
              {step.complete ? <Check size={16} /> : index + 1}
            </span>
            <span>
              <strong>{step.title}</strong>
              <small>{step.detail}</small>
            </span>
          </li>
        ))}
      </ol>

      {disabled && (
        <p className="phone-warning" role="status">
          <Info size={18} aria-hidden="true" />
          Resolve the workspace saving notice before changing this phone session.
        </p>
      )}
      {reviewNeeded && (
        <p className="phone-warning" role="status">
          <Info size={18} aria-hidden="true" />
          Review the instruction wording on the board before sharing it for a call.
        </p>
      )}
      {planSizeInvalid && (
        <p className="phone-warning" role="status">
          <Info size={18} aria-hidden="true" />
          This phone test supports 1–3 short instructions. Use a smaller handover before sharing it.
        </p>
      )}
      {capabilities && !capabilities.available && (
        <p className="phone-warning" role="status">
          <AlertCircle size={18} aria-hidden="true" />
          {capabilities.reason}
        </p>
      )}
      {loading && (
        <p role="status" className="phone-restoring">
          <LoaderCircle size={18} className="spin" aria-hidden="true" />
          Restoring this handover’s phone session…
        </p>
      )}
      {stale && (
        <div className="phone-warning" role="status" data-testid="phone-stale">
          <RefreshCw size={18} aria-hidden="true" />
          <div>
            <strong>Instructions changed. New explanation required.</strong>
            <p>Review and publish the current plan. The previous result cannot be applied.</p>
          </div>
        </div>
      )}
      {!stale && localWorkChanged && (
        <div className="phone-warning" role="status" data-testid="phone-local-changed">
          <RefreshCw size={18} aria-hidden="true" />
          <p>
            The board has new work. Start a new session from the latest board before applying a
            phone result.
          </p>
        </div>
      )}

      {(!access || stale) && (
        <div className="phone-setup-grid">
          <div className="phone-review">
            <div className="phone-section-heading">
              <h3 ref={reviewHeadingRef} tabIndex={-1} data-testid="phone-review-heading">
                {stale ? 'Review the updated plan' : 'Review the plan'}
              </h3>
              <span className="phone-note">1–3 short instructions</span>
            </div>
            <p className="phone-people">
              {state.outgoingName}
              <ArrowRight size={16} aria-hidden="true" />
              {state.incomingName}
            </p>
            <details className="phone-instructions" open>
              <summary>
                <Box size={17} aria-hidden="true" />
                <span>
                  {state.items.length} instruction{state.items.length === 1 ? '' : 's'} ·{' '}
                  {languageNames[state.participantLanguages.incoming]}
                </span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <ol className="phone-plan-list">
                {state.items.map((item) => (
                  <li key={item.id}>
                    <PhoneInstruction item={item} language={state.participantLanguages.incoming} />
                  </li>
                ))}
              </ol>
            </details>
            <label className="phone-consent phone-plan-approval">
              <input
                type="checkbox"
                checked={approved}
                onChange={(event) => setApproved(event.target.checked)}
                disabled={!canControl || reviewNeeded || planSizeInvalid}
                data-testid="phone-approve"
              />
              <span>
                I reviewed this plan and approve sharing these instructions and names with the phone
                service.
              </span>
            </label>
            <p className="phone-note phone-plan-length">
              {sessionMode === 'live'
                ? 'Keep the complete reply under 20 seconds.'
                : 'Type a short, complete reply in your own words.'}
            </p>
          </div>

          <div className="phone-setup-actions">
            <div className="phone-channel-choice">
              <h3>{access ? 'This session’s channel' : 'Choose how to explain'}</h3>
              {!access ? (
                <div className="phone-mode-choice" role="group" aria-label="Phone session mode">
                  <button
                    className="phone-mode-option"
                    type="button"
                    aria-label="Try rehearsal"
                    aria-pressed={mode === 'rehearsal'}
                    disabled={busy}
                    onClick={() => setMode('rehearsal')}
                  >
                    <MessageSquare size={20} aria-hidden="true" />
                    <span>
                      <strong>Try rehearsal</strong>
                      <small>Typed replies · no call</small>
                    </span>
                    {mode === 'rehearsal' && <Check size={16} aria-hidden="true" />}
                  </button>
                  <button
                    className="phone-mode-option"
                    type="button"
                    aria-label="Use live calling"
                    aria-pressed={mode === 'live'}
                    disabled={busy || !capabilities?.liveConfigured}
                    onClick={() => setMode('live')}
                  >
                    <Phone size={20} aria-hidden="true" />
                    <span>
                      <strong>Use live calling</strong>
                      <small>
                        {capabilities?.liveConfigured ? 'Call an expected receiver' : 'Key not set'}
                      </small>
                    </span>
                    {mode === 'live' && <Check size={16} aria-hidden="true" />}
                  </button>
                </div>
              ) : (
                <p className="phone-note">
                  {sessionMode === 'live'
                    ? 'Live phone · Vobiz'
                    : 'Typed rehearsal · no phone call'}
                </p>
              )}
            </div>
            {tokenField}
            {!session && requestError}
            <div className="phone-publish">
              <button
                className="button button-primary"
                type="button"
                data-testid="phone-publish"
                disabled={
                  !canControl ||
                  !approved ||
                  reviewNeeded ||
                  planSizeInvalid ||
                  !!lost ||
                  (mode === 'live' &&
                    (!capabilities?.liveConfigured || (needsToken && !token.trim())))
                }
                onClick={() => void publish()}
              >
                {busy ? (
                  <LoaderCircle size={17} className="spin" aria-hidden="true" />
                ) : (
                  <ArrowRight size={17} aria-hidden="true" />
                )}
                {access
                  ? 'Publish updated instructions'
                  : mode === 'live'
                    ? 'Share approved instructions'
                    : 'Start rehearsal'}
              </button>
              <p className="phone-note">
                {!approved
                  ? 'Approve the reviewed plan to continue.'
                  : access
                    ? 'A fresh whole-plan check replaces the previous phone confirmation.'
                    : mode === 'live'
                      ? 'Sharing the plan does not place a call.'
                      : 'Next, type the receiver’s explanation in their own words.'}
              </p>
            </div>
            {!session && sessionDetails}
          </div>
        </div>
      )}

      {session && (
        <div className="phone-session-grid">
          <div className="phone-conversation">
            <div
              className="phone-session-status"
              aria-live="polite"
              data-testid="phone-session-status"
            >
              <strong className="phone-outcome" data-outcome={stale ? 'stale' : session.outcome}>
                {stale ? 'Previous plan · cannot apply' : outcomes[session.outcome]}
              </strong>
              {session.mode === 'live' && (
                <span className="phone-call-status" data-status={session.status}>
                  {liveStatuses[session.status]}
                </span>
              )}
              {session.mode === 'rehearsal' && session.status === 'ended' && (
                <span className="phone-call-status">Rehearsal ended</span>
              )}
              {session.mode === 'rehearsal' && session.status === 'failed' && (
                <span className="phone-call-status" data-status="failed">
                  Rehearsal failed
                </span>
              )}
            </div>

            {lost ? (
              <div className="phone-error" role="alert" data-testid="phone-session-lost">
                <AlertCircle size={18} aria-hidden="true" />
                <p>{lost}</p>
              </div>
            ) : (
              pollError && (
                <div className="phone-warning" role="status" data-testid="phone-updates-paused">
                  <RefreshCw size={17} aria-hidden="true" />
                  <p>{pollError}</p>
                </div>
              )
            )}

            <div className="phone-current-prompt" data-testid="phone-current-prompt">
              <MessageSquare size={26} aria-hidden="true" />
              <div>
                <span className="phone-label">
                  {stale
                    ? 'Previous prompt'
                    : session.mode === 'rehearsal'
                      ? 'Next reply'
                      : 'Current agent prompt'}
                </span>
                <p
                  ref={nextReplyRef}
                  tabIndex={-1}
                  lang={session.language}
                  data-testid="phone-next-reply-instruction"
                >
                  {displayedPrompt}
                </p>
                {displayedPrompt !== session.currentPrompt && (
                  <details className="phone-full-prompt">
                    <summary>
                      Read full prompt
                      <ChevronDown size={14} aria-hidden="true" />
                    </summary>
                    <p lang={session.language}>{session.currentPrompt}</p>
                  </details>
                )}
              </div>
            </div>
            <p
              className="phone-next-action"
              data-testid="phone-next-action"
              hidden={!showNextAction}
            >
              {nextAction}
            </p>

            {latestReply ? (
              <div className="phone-latest-reply" data-testid="phone-latest-reply">
                <span className="phone-avatar" aria-hidden="true">
                  {session.state.incomingName.trim().slice(0, 1).toLocaleUpperCase()}
                </span>
                <div>
                  <div className="phone-reply-heading">
                    <strong>{session.state.incomingName}</strong>
                    <span>
                      Version {latestReply.version}
                      {latestReply.version !== session.version ? ' · previous check' : ''}
                    </span>
                  </div>
                  <span className="phone-label">{sourceNames[latestReply.source]}</span>
                  <blockquote lang={session.language}>{latestReply.text}</blockquote>
                </div>
              </div>
            ) : (
              <p className="phone-waiting-reply" data-testid="phone-waiting-reply">
                <MessageSquare size={17} aria-hidden="true" />
                {session.state.incomingName}’s explanation will appear here.
              </p>
            )}

            {requestError}

            {session.mode === 'rehearsal' ? (
              <form
                className="phone-rehearsal"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!access || lost || stale || localWorkChanged || !text.trim()) return;
                  const sentText = text.trim();
                  void run(async () => {
                    if (
                      !turnRequest.current ||
                      turnRequest.current.text !== sentText ||
                      turnRequest.current.version !== session.version
                    )
                      turnRequest.current = {
                        text: sentText,
                        utteranceId: crypto.randomUUID(),
                        version: session.version,
                      };
                    const next = await rehearsal.transcript(
                      access.id,
                      sentText,
                      turnRequest.current.utteranceId,
                      session.version,
                    );
                    if (!mounted.current) return;
                    accept(next);
                    if (!rehearsal.store.survivesReload) setNotice(NOT_KEPT);
                    setText('');
                    turnRequest.current = null;
                    focusAfterAction.current = 'reply';
                  });
                }}
              >
                <label className="field">
                  Receiver’s rehearsal reply
                  <textarea
                    rows={3}
                    maxLength={4000}
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    data-testid="phone-rehearsal-text"
                    placeholder="Type what the receiver would say."
                    disabled={
                      !canControl ||
                      !!lost ||
                      stale ||
                      localWorkChanged ||
                      session.status === 'ended'
                    }
                  />
                </label>
                <button
                  type="submit"
                  className={'button ' + (session.outcome === 'confirmed' ? '' : 'button-primary')}
                  data-testid="phone-send-rehearsal"
                  disabled={
                    !canControl ||
                    !!lost ||
                    stale ||
                    localWorkChanged ||
                    !text.trim() ||
                    session.status === 'ended'
                  }
                >
                  {busy ? (
                    <LoaderCircle size={17} className="spin" aria-hidden="true" />
                  ) : (
                    <ArrowRight size={17} aria-hidden="true" />
                  )}
                  Send rehearsal reply
                </button>
              </form>
            ) : (
              <div className="phone-live-controls">
                {!stale && tokenField}
                <label className="field">
                  Receiver’s phone number
                  <input
                    type="tel"
                    value={to}
                    onChange={(event) => {
                      setTo(event.target.value);
                      setConsent(false);
                    }}
                    autoComplete="tel"
                    placeholder="+91…"
                    data-testid="phone-number"
                    disabled={busy || !!callInProgress}
                  />
                </label>
                <label className="phone-consent">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(event) => setConsent(event.target.checked)}
                    disabled={busy || !!callInProgress}
                    data-testid="phone-call-consent"
                  />
                  <span>
                    The receiver expects this call and agrees to have their replies transcribed for
                    this handover.
                  </span>
                </label>
                <div className="phone-actions">
                  <button
                    type="button"
                    className={
                      'button ' + (session.outcome === 'confirmed' ? '' : 'button-primary')
                    }
                    data-testid="phone-call"
                    disabled={
                      !canControl ||
                      !!lost ||
                      stale ||
                      localWorkChanged ||
                      !!callInProgress ||
                      !consent ||
                      !/^\+[1-9]\d{7,14}$/.test(to.trim()) ||
                      (needsToken && !token.trim()) ||
                      !capabilities?.liveConfigured
                    }
                    onClick={() =>
                      void run(async () => {
                        if (!access) return;
                        if (!liveRequest.current || liveRequest.current.to !== to.trim())
                          liveRequest.current = { to: to.trim(), requestId: crypto.randomUUID() };
                        const next = await startPhoneCall(
                          access,
                          to.trim(),
                          token,
                          liveRequest.current.requestId,
                        );
                        if (!mounted.current) return;
                        accept(next);
                        setConsent(false);
                        liveRequest.current = null;
                      })
                    }
                  >
                    <Phone size={17} aria-hidden="true" />
                    Call this number
                  </button>
                  <button
                    type="button"
                    className="button"
                    data-testid="phone-end"
                    disabled={!canControl || !callInProgress}
                    onClick={() =>
                      void run(async () => {
                        if (access) accept(await endPhoneCall(access, token));
                      })
                    }
                  >
                    <PhoneOff size={17} aria-hidden="true" />
                    End call
                  </button>
                </div>
                <details className="phone-inbound phone-details">
                  <summary>
                    <PhoneIncoming size={17} aria-hidden="true" />
                    <span>Receive an incoming call</span>
                    <ChevronDown size={16} aria-hidden="true" />
                  </summary>
                  <div>
                    <p>
                      {capabilities?.inboundNumber
                        ? 'Vobiz number: ' + capabilities.inboundNumber
                        : 'Configure a Vobiz inbound number to use this session’s answer URL.'}
                    </p>
                    <p className="phone-note">
                      A deployment operator connects this answer URL to the Vobiz number. Preparing
                      it does not call anyone.
                    </p>
                    <button
                      type="button"
                      className="button button-small"
                      data-testid="phone-prepare-inbound"
                      disabled={
                        !canControl ||
                        !!lost ||
                        stale ||
                        localWorkChanged ||
                        !!callInProgress ||
                        (needsToken && !token.trim())
                      }
                      onClick={() =>
                        void run(async () => {
                          if (access) setInbound(await preparePhoneInbound(access, token));
                        })
                      }
                    >
                      Prepare incoming call
                    </button>
                    {inbound && (
                      <label className="field">
                        Answer URL · HTTP POST
                        <input
                          readOnly
                          value={inbound.answerUrl}
                          aria-label="Incoming call answer URL"
                          onFocus={(event) => event.target.select()}
                        />
                        <span className="phone-note">
                          This URL grants access to this handover’s call. Share it only with your
                          deployment operator.
                        </span>
                      </label>
                    )}
                  </div>
                </details>
              </div>
            )}
            {sessionDetails}
          </div>

          <aside className="phone-plan-rail" aria-label="Published plan and application">
            <details
              className="phone-checks phone-plan-disclosure"
              data-testid="phone-checks"
              open={planExpanded}
              onToggle={(event) => setPlanExpanded(event.currentTarget.open)}
            >
              <summary>
                <Box size={20} aria-hidden="true" />
                <span>
                  <strong>
                    {stale ? 'Previous published plan' : 'Published plan'} ·{' '}
                    {session.state.items.length} items
                  </strong>
                  <small>Version {session.version}</small>
                </span>
                <ChevronDown size={17} aria-hidden="true" />
              </summary>
              <ul className="phone-plan-list">
                {comparisons.map((comparison) => {
                  const item = session.state.items.find((entry) => entry.id === comparison.itemId);
                  const waiting = !hasCurrentReply && !stale;
                  const label =
                    stale || comparison.stale
                      ? 'Needs a fresh explanation'
                      : waiting
                        ? 'Waiting for explanation'
                        : comparison.confirmed
                          ? 'Matched and confirmed'
                          : comparison.status === 'agreement'
                            ? 'Matches · needs confirmation'
                            : comparison.status === 'contradiction'
                              ? 'Details conflict'
                              : comparison.status === 'omission'
                                ? 'Details missing'
                                : 'Unclear · repeat needed';
                  const StatusIcon = waiting
                    ? MessageSquare
                    : stale || comparison.stale
                      ? RefreshCw
                      : comparison.confirmed
                        ? Check
                        : comparison.status === 'agreement'
                          ? Check
                          : AlertCircle;
                  return (
                    <li
                      key={comparison.itemId}
                      data-status={
                        waiting
                          ? 'waiting'
                          : stale || comparison.stale
                            ? 'stale'
                            : comparison.status
                      }
                      data-confirmed={comparison.confirmed && !stale && !comparison.stale}
                    >
                      {item ? (
                        <PhoneInstruction item={item} language={session.language} />
                      ) : (
                        <h4>{comparison.itemId}</h4>
                      )}
                      <strong className="phone-item-status">
                        <StatusIcon size={14} aria-hidden="true" />
                        {label}
                      </strong>
                    </li>
                  );
                })}
              </ul>
              <details className="phone-full-instructions">
                <summary>
                  Full instruction wording
                  <ChevronDown size={15} aria-hidden="true" />
                </summary>
                <ol>
                  {session.state.items.map((item) => (
                    <li key={item.id} lang={session.language}>
                      {describeInstruction(item, session.language)}
                    </li>
                  ))}
                </ol>
              </details>
            </details>

            <div
              className="phone-result-actions"
              data-awaiting-confirmation={session.outcome === 'awaiting-confirmation'}
            >
              <button
                type="button"
                className={
                  'button ' + (session.outcome === 'confirmed' && !applied ? 'button-primary' : '')
                }
                data-testid="phone-apply"
                disabled={
                  !canControl ||
                  stale ||
                  localWorkChanged ||
                  !!lost ||
                  !!pollError ||
                  !session.turns.some((turn) => turn.role === 'worker') ||
                  appliedResult === resultKey
                }
                onClick={() => {
                  if (onApply(session.state, session.sourceInstructionKey)) {
                    setAppliedResult(resultKey);
                    if (access) remember(access, session.state.updatedAt);
                    setNotice(
                      'Phone check applied to this board. The record does not verify that physical work happened.',
                    );
                  } else
                    setError(
                      'The phone result could not be applied. Review the current board and publish again.',
                    );
                }}
              >
                <Check size={17} aria-hidden="true" />
                {appliedResult === resultKey ? 'Applied to board' : 'Apply check to board'}
              </button>
              <p className="phone-apply-note">
                {session.outcome !== 'confirmed'
                  ? 'Confirmation stays pending.'
                  : applied
                    ? 'The checked plan is saved on the board.'
                    : 'The board changes only when you apply.'}
              </p>
              <button
                type="button"
                className="text-button phone-new-session"
                disabled={!canControl || (!!callInProgress && !lost)}
                onClick={forget}
                data-testid="phone-new-session"
              >
                <Plus size={17} aria-hidden="true" />
                Start a new session
              </button>
            </div>

            <details className="phone-transcript phone-details">
              <summary>
                <FileText size={17} aria-hidden="true" />
                <span>Original conversation · {session.turns.length} turns</span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <ol>
                {session.turns.map((turn) => (
                  <li key={turn.id} className={'phone-turn is-' + turn.role}>
                    <div>
                      <strong>
                        {turn.role === 'agent' ? 'Vakya' : session.state.incomingName}
                      </strong>
                      <span>
                        {sourceNames[turn.source]} · version {turn.version}
                      </span>
                    </div>
                    <p lang={session.language}>{turn.text}</p>
                  </li>
                ))}
              </ol>
              <p className="phone-note">
                Original turns stay unchanged. A correction is a new reply. A recorded agent prompt
                does not verify that it was heard.
              </p>
            </details>
          </aside>
        </div>
      )}

      {access && !session && !loading && (
        <div className="phone-resume">
          {(lost || pollError) && (
            <p className="phone-warning" role="status" data-testid="phone-resume-message">
              <RefreshCw size={17} aria-hidden="true" />
              {lost || pollError}
            </p>
          )}
          {requestError}
          <button type="button" className="button" onClick={forget}>
            <Plus size={17} aria-hidden="true" />
            Start a new session
          </button>
        </div>
      )}
      {notice && (
        <p className="phone-notice" role="status">
          <Check size={16} aria-hidden="true" />
          {notice}
        </p>
      )}
    </section>
  );
}
