import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  LoaderCircle,
  Phone,
  PhoneIncoming,
  PhoneOff,
  RefreshCw,
} from 'lucide-react';
import { compareHandover, pendingSourceReviewItemIds } from '../domain';
import type { HandoverState } from '../domain/types';
import { describeInstruction } from '../lib/language';
import {
  createPhoneSession,
  endPhoneCall,
  getPhoneCapabilities,
  getPhoneSession,
  PhoneApiError,
  preparePhoneInbound,
  publishPhoneInstructions,
  startPhoneCall,
  submitPhoneRehearsal,
  type AvailablePhoneCapabilities,
  type PhoneSessionAccess,
} from '../lib/phoneApi';
import { instructionKey, type PhoneMode, type PhoneSession, type PhoneTurn } from '../phone/types';
import '../phone/phone.css';

const STORAGE_PREFIX = 'bolrelay.phone-session.v1:';
interface SavedSession extends PhoneSessionAccess {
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
      ? value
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
const errorMessage = (cause: unknown) =>
  cause instanceof Error ? cause.message : 'The phone request did not finish.';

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
  const [access, setAccess] = useState<PhoneSessionAccess | null>(saved);
  const [session, setSession] = useState<PhoneSession | null>(null);
  const [boardUpdatedAt, setBoardUpdatedAt] = useState(saved?.boardUpdatedAt ?? '');
  const [capabilities, setCapabilities] = useState<AvailablePhoneCapabilities | null>(null);
  const [mode, setMode] = useState<PhoneMode>('rehearsal');
  const [approved, setApproved] = useState(false);
  const [token, setToken] = useState('');
  const [to, setTo] = useState('');
  const [consent, setConsent] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!!saved);
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const [notice, setNotice] = useState('');
  const [appliedResult, setAppliedResult] = useState<string | null>(null);
  const [inbound, setInbound] = useState<{ answerUrl: string; method: 'POST' } | null>(null);
  const mounted = useRef(true);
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
  const nextAction = stale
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
    if (!access) return;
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
          accept(next);
          setPollError('');
        } catch (cause) {
          if (stopped) return;
          setPollError(
            cause instanceof PhoneApiError && [401, 403, 404, 410].includes(cause.status)
              ? 'This session cannot be resumed. Start a new session when the service is available.'
              : 'Updates paused. The last result is shown; it may be out of date.',
          );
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

  const remember = (nextAccess: PhoneSessionAccess, updatedAt: string) => {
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
    } catch {
      setNotice('The session works now, but this browser cannot keep it after a reload.');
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
      if (mounted.current) setError(errorMessage(cause));
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const publish = () =>
    run(async () => {
      const source = state;
      if (access && session) {
        const next = await publishPhoneInstructions(access, source, session.version, token);
        if (!mounted.current) return;
        accept(next);
        remember(access, source.updatedAt);
        setNotice(
          'Updated instructions shared. The receiver must explain the whole current plan again.',
        );
      } else {
        const result = await createPhoneSession(source, mode, token);
        if (!mounted.current) return;
        accept(result.session);
        setAccess(result.access);
        remember(result.access, source.updatedAt);
        setNotice(
          mode === 'live'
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
    });

  const forget = () => {
    if (callInProgress || busy) return;
    operationEpoch.current++;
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
    setNotice('Ready for a new session. No call has been placed.');
  };

  return (
    <section className="phone-panel" aria-labelledby="phone-heading" data-testid="phone-panel">
      <div className="phone-heading-row">
        <div className="phone-heading">
          <Phone size={22} aria-hidden="true" />
          <div>
            <h2 id="phone-heading">Phone handover</h2>
            <p>
              Review a short plan, hear the receiver’s explanation, then apply the checked result.
            </p>
          </div>
        </div>
        <span
          className={`phone-mode ${session?.mode === 'live' && session.status === 'connected' ? 'is-connected' : ''}`}
          data-testid="phone-mode"
        >
          {sessionMode === 'live' ? 'Live phone · Vobiz' : 'Rehearsal · no phone call'}
        </span>
      </div>

      <div className="phone-provider-strip" aria-label="Current phone service configuration">
        <span>
          Telephone <strong>Vobiz</strong>
        </span>
        <span data-testid="phone-speech-provider">
          Current speech <strong>{speechProviderName}</strong>
        </span>
        <span className="phone-readiness" data-testid="phone-readiness">
          {!capabilities
            ? 'Checking configuration…'
            : capabilities.liveConfigured
              ? 'Server configured'
              : 'Live calling needs setup'}
        </span>
      </div>
      {capabilities && !capabilities.liveConfigured && (
        <p className="phone-availability" data-testid="phone-availability">
          {capabilities.rehearsalAvailable
            ? 'Typed rehearsal is available without keys. It makes no phone call.'
            : capabilities.reason ||
              'The phone service is unavailable. The handover board still works.'}
        </p>
      )}

      {disabled && (
        <p className="phone-warning" role="status">
          Resolve the workspace saving notice before changing this phone session.
        </p>
      )}
      {reviewNeeded && (
        <p className="phone-warning" role="status">
          Review the instruction wording on the board before sharing it for a call.
        </p>
      )}
      {planSizeInvalid && (
        <p className="phone-warning" role="status">
          This phone test supports 1–3 short instructions. Use a smaller handover before sharing it.
        </p>
      )}
      {loading && (
        <p role="status" className="phone-note">
          Restoring this handover’s phone session…
        </p>
      )}

      {stale && (
        <div className="phone-warning" role="status" data-testid="phone-stale">
          <strong>Instructions changed—new explanation required.</strong>
          <p>
            This session still refers to the previous plan. Review and publish the current
            instructions before continuing.
          </p>
        </div>
      )}
      {!stale && localWorkChanged && (
        <div className="phone-warning" role="status" data-testid="phone-local-changed">
          The board has new work since these instructions were shared. Start a new session from the
          latest board before applying a phone result.
        </div>
      )}

      {(!access || stale) && (
        <div className="phone-review">
          <h3 className="phone-step-heading">
            <span aria-hidden="true">1</span> Review instructions
          </h3>
          <p className="phone-note">
            Use 1–3 short instructions. The complete reply must fit in under 20 seconds.
          </p>
          <details className="phone-instructions" open>
            <summary>
              {state.outgoingName} → {state.incomingName} · {state.items.length} instruction
              {state.items.length === 1 ? '' : 's'} ·{' '}
              {languageNames[state.participantLanguages.incoming]}
            </summary>
            <ol>
              {state.items.map((item) => (
                <li key={item.id}>
                  {describeInstruction(item, state.participantLanguages.incoming)}
                </li>
              ))}
            </ol>
          </details>
          <label className="phone-consent">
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
        </div>
      )}

      {(!access || stale) && (
        <div className="phone-channel-choice">
          <h3 className="phone-step-heading">
            <span aria-hidden="true">2</span>{' '}
            {access ? 'Keep this session’s channel' : 'Choose rehearsal or live'}
          </h3>
          {!access ? (
            <div className="phone-mode-choice" role="group" aria-label="Phone session mode">
              <button
                className={`button button-small ${mode === 'rehearsal' ? 'language-selected' : ''}`}
                type="button"
                aria-pressed={mode === 'rehearsal'}
                disabled={busy}
                onClick={() => setMode('rehearsal')}
              >
                Try rehearsal
              </button>
              <button
                className={`button button-small ${mode === 'live' ? 'language-selected' : ''}`}
                type="button"
                aria-pressed={mode === 'live'}
                disabled={busy || !capabilities?.liveConfigured}
                onClick={() => setMode('live')}
              >
                Use live calling
              </button>
            </div>
          ) : (
            <p className="phone-note">
              {sessionMode === 'live' ? 'Live phone · Vobiz' : 'Typed rehearsal · no phone call'}
            </p>
          )}
          {!access && (
            <p className="phone-note">
              {mode === 'rehearsal'
                ? 'Type the receiver’s replies to try the same checks without a phone.'
                : 'Share the reviewed plan first. Calling requires a separate, explicit action.'}
            </p>
          )}
        </div>
      )}

      {needsToken && (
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
          <span className="phone-note">
            Kept only while this workspace is open. Provider keys stay on the server.
          </span>
        </label>
      )}

      {(!access || stale) && (
        <div className="phone-publish">
          <h3 className="phone-step-heading">
            <span aria-hidden="true">3</span>{' '}
            {access
              ? 'Publish the current plan'
              : mode === 'live'
                ? 'Share, then start the call'
                : 'Start and explain the plan'}
          </h3>
          <button
            className="button button-primary"
            type="button"
            data-testid="phone-publish"
            disabled={
              !canControl ||
              !approved ||
              reviewNeeded ||
              planSizeInvalid ||
              !capabilities?.available ||
              (mode === 'rehearsal' && !capabilities.rehearsalAvailable) ||
              (mode === 'live' && (!capabilities.liveConfigured || (needsToken && !token.trim())))
            }
            onClick={() => void publish()}
          >
            {busy ? <LoaderCircle size={17} className="spin" /> : <ArrowRight size={17} />}
            {access
              ? 'Publish updated instructions'
              : mode === 'live'
                ? 'Share approved instructions'
                : 'Start rehearsal'}
          </button>
          {access && (
            <p className="phone-note">
              Publishing starts a fresh whole-plan check; previous phone confirmations do not carry
              over.
            </p>
          )}
          {!approved && (
            <p className="phone-note">Approve the reviewed instructions above to continue.</p>
          )}
        </div>
      )}

      {session && (
        <>
          {!stale && (
            <h3 className="phone-step-heading phone-active-heading">
              <span aria-hidden="true">3</span> Explain, check and apply
            </h3>
          )}
          <div
            className="phone-session-status"
            aria-live="polite"
            data-testid="phone-session-status"
          >
            <div>
              <span className="phone-label">{session.mode === 'live' ? 'Call' : 'Session'}</span>
              <strong>
                {session.mode === 'live'
                  ? liveStatuses[session.status]
                  : session.status === 'ended'
                    ? 'Rehearsal ended'
                    : 'Typed rehearsal'}
              </strong>
            </div>
            <div>
              <span className="phone-label">Explanation check</span>
              <strong>{stale ? 'Previous plan · cannot apply' : outcomes[session.outcome]}</strong>
            </div>
          </div>
          <p className="phone-next-action" data-testid="phone-next-action">
            <strong>Next:</strong> {nextAction}
          </p>
          <div className="phone-current-prompt" data-testid="phone-current-prompt">
            <span className="phone-label">
              {session.mode === 'rehearsal' ? 'Rehearsal prompt' : 'Current agent prompt'}
            </span>
            <p lang={session.language}>{session.currentPrompt}</p>
          </div>
          {latestReply && (
            <div className="phone-latest-reply" data-testid="phone-latest-reply">
              <span className="phone-label">
                {session.state.incomingName} · {sourceNames[latestReply.source]} · version{' '}
                {latestReply.version}
                {latestReply.version !== session.version ? ' · previous check' : ''}
              </span>
              <blockquote lang={session.language}>{latestReply.text}</blockquote>
            </div>
          )}

          {session.mode === 'rehearsal' ? (
            <form
              className="phone-rehearsal"
              onSubmit={(event) => {
                event.preventDefault();
                if (!access || stale || localWorkChanged || !text.trim()) return;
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
                  const next = await submitPhoneRehearsal(
                    access,
                    sentText,
                    session.version,
                    turnRequest.current.utteranceId,
                  );
                  if (!mounted.current) return;
                  accept(next);
                  setText('');
                  turnRequest.current = null;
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
                  placeholder="Type what the receiver would say, in their own words."
                  disabled={!canControl || stale || localWorkChanged || session.status === 'ended'}
                />
              </label>
              <p className="phone-note">
                Typed text tests the conversation logic. It does not test a phone line, speech
                recognition, or audio quality.
              </p>
              <button
                type="submit"
                className="button button-primary"
                data-testid="phone-send-rehearsal"
                disabled={
                  !canControl ||
                  stale ||
                  localWorkChanged ||
                  !text.trim() ||
                  session.status === 'ended'
                }
              >
                {busy ? <LoaderCircle size={17} className="spin" /> : <ArrowRight size={17} />} Send
                rehearsal reply
              </button>
            </form>
          ) : (
            <div className="phone-live-controls">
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
                  className="button button-primary"
                  data-testid="phone-call"
                  disabled={
                    !canControl ||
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
                  <Phone size={17} /> Call this number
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
                  <PhoneOff size={17} /> End call
                </button>
              </div>
              <details className="phone-inbound">
                <summary>
                  <PhoneIncoming size={16} /> Receive an incoming call instead
                </summary>
                <p>
                  {capabilities?.inboundNumber
                    ? `Vobiz number: ${capabilities.inboundNumber}`
                    : 'Configure a Vobiz inbound number to use this session’s answer URL.'}
                </p>
                <p className="phone-note">
                  A deployment operator connects the answer URL to the Vobiz number. This button
                  does not call anyone.
                </p>
                <button
                  type="button"
                  className="button button-small"
                  data-testid="phone-prepare-inbound"
                  disabled={
                    !canControl ||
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
              </details>
            </div>
          )}

          <div className="phone-checks" data-testid="phone-checks">
            <h3>Check against the published plan</h3>
            <ul>
              {comparisons.map((comparison) => {
                const item = session.state.items.find((entry) => entry.id === comparison.itemId);
                const label =
                  stale || comparison.stale
                    ? 'Needs a fresh explanation'
                    : comparison.confirmed
                      ? 'Matched and confirmed'
                      : comparison.status === 'agreement'
                        ? 'Matches · needs confirmation'
                        : comparison.status === 'contradiction'
                          ? 'Details conflict'
                          : comparison.status === 'omission'
                            ? 'Details missing'
                            : 'Unclear · repeat needed';
                return (
                  <li key={comparison.itemId} data-status={comparison.status}>
                    <span>
                      <span className="phone-item-name">{item?.label ?? comparison.itemId}</span>
                      {item && <small>{describeInstruction(item, session.language)}</small>}
                    </span>
                    <strong>{label}</strong>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="phone-result-actions">
            <button
              type="button"
              className={`button ${session.outcome === 'confirmed' ? 'button-primary' : ''}`}
              data-testid="phone-apply"
              disabled={
                !canControl ||
                stale ||
                localWorkChanged ||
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
              <Check size={17} />{' '}
              {appliedResult === resultKey ? 'Applied to board' : 'Apply check to board'}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={!canControl || !!callInProgress}
              onClick={forget}
              data-testid="phone-new-session"
            >
              Start a new session
            </button>
          </div>
          <p className="phone-note">
            {session.outcome !== 'confirmed' && 'Applying this check keeps confirmation pending. '}
            An explanation match does not prove understanding, identity, or completed work.
          </p>
          <details className="phone-transcript">
            <summary>Conversation record · {session.turns.length} turns</summary>
            <ol>
              {session.turns.map((turn) => (
                <li key={turn.id} className={`phone-turn is-${turn.role}`}>
                  <div>
                    <strong>
                      {turn.role === 'agent' ? 'BolRelay' : session.state.incomingName}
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
              Original turns remain unchanged. A correction is a new reply, not an edit of the
              recognized words. An agent prompt in this record does not verify that it was heard.
            </p>
          </details>
        </>
      )}

      {access && !session && !loading && (
        <button type="button" className="button button-small" onClick={forget}>
          Start a new session
        </button>
      )}
      {pollError && (
        <div className="phone-warning" role="status">
          <RefreshCw size={17} />
          <p>{pollError}</p>
        </div>
      )}
      {(error || session?.lastError) && (
        <div className="phone-error" role="alert">
          <AlertCircle size={17} />
          <p>{error || session?.lastError}</p>
        </div>
      )}
      {notice && (
        <p className="phone-notice" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}
