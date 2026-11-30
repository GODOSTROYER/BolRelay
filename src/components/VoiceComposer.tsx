import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  LoaderCircle,
  Mic,
  Square,
  X,
  Volume2,
} from 'lucide-react';
import type { Language, ParticipantRole } from '../domain/types';
import { useVoiceCapture, type CapturedAudio } from '../hooks/useVoiceCapture';
import { ui } from '../lib/language';
import { stopSpeechOutput } from '../hooks/useSpeechOutput';

export const LANGUAGE_LABELS: Record<Language, string> = {
  'en-IN': 'English',
  'hi-IN': 'हिन्दी',
  'mr-IN': 'मराठी',
};

interface Props {
  role: ParticipantRole;
  setRole: (role: ParticipantRole) => void;
  text: string;
  setText: (text: string) => void;
  language: Language;
  setLanguage: (language: Language) => void;
  name: string;
  busy: boolean;
  onSubmit: () => void;
  onAudio: (audio: CapturedAudio | null) => void;
  scope?: string;
  /** The question being answered, repeated beside the field while it is on screen. */
  scopeQuestion?: string;
  clearScope: () => void;
  compact?: boolean;
  draftUnchecked?: boolean;
  exampleTools?: (disabled: boolean) => ReactNode;
  contextKey?: string;
}

export function VoiceComposer({
  role,
  setRole,
  text,
  setText,
  language,
  setLanguage,
  name,
  busy,
  onSubmit,
  onAudio,
  scope,
  scopeQuestion,
  clearScope,
  compact = false,
  draftUnchecked = false,
  exampleTools,
  contextKey = '',
}: Props) {
  const [menu, setMenu] = useState(false);
  const [languageFocus, setLanguageFocus] = useState(0);
  const [audioUrl, setAudioUrl] = useState('');
  const textArea = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // When an on-screen keyboard opens over the focused field, scroll it (and the
    // question beside it) back above the keyboard and the sticky actions.
    const viewport = window.visualViewport;
    if (!viewport) return;
    const keepVisible = () =>
      window.requestAnimationFrame(() => {
        const inset = parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue('--keyboard-inset'),
        );
        if (inset > 0 && document.activeElement === textArea.current)
          textArea.current?.scrollIntoView({ block: 'nearest' });
      });
    viewport.addEventListener('resize', keepVisible);
    return () => viewport.removeEventListener('resize', keepVisible);
  }, []);
  const languageButton = useRef<HTMLButtonElement>(null);
  const languageOptions = useRef<(HTMLButtonElement | null)[]>([]);
  const languageValues = Object.keys(LANGUAGE_LABELS) as Language[];
  const voice = useVoiceCapture(
    language,
    setText,
    (audio) => {
      setAudioUrl((prior) => {
        if (prior) URL.revokeObjectURL(prior);
        return URL.createObjectURL(audio.blob);
      });
      onAudio(audio);
    },
    `${contextKey}:${role}:${scope ?? 'full'}`,
  );
  useEffect(
    () => () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    },
    [audioUrl],
  );
  useEffect(() => {
    if (scope) textArea.current?.focus();
  }, [scope]);
  useEffect(() => {
    setAudioUrl('');
    onAudio(null);
  }, [contextKey, role, scope, language, onAudio]);
  useEffect(() => {
    if (menu) languageOptions.current[languageFocus]?.focus();
  }, [menu, languageFocus]);
  const openLanguages = () => {
    setLanguageFocus(languageValues.indexOf(language));
    setMenu(true);
  };
  const closeLanguages = () => {
    setMenu(false);
    languageButton.current?.focus();
  };
  const fieldHeading =
    language === 'en-IN'
      ? `${name}’s ${role === 'incoming' ? 'reply' : 'instructions'}`
      : `${name} · ${ui(language, role === 'incoming' ? 'incoming' : 'outgoing')}`;
  const roles: ParticipantRole[] = ['outgoing', 'incoming'];
  const inactiveRole = role === 'incoming' ? 'outgoing' : 'incoming';
  return (
    <section
      className={`panel composer ${compact ? 'composer-compact' : ''}`}
      aria-labelledby="composer-heading"
      lang={language}
    >
      <div className="composer-heading">
        <h2 id="composer-heading">{compact ? fieldHeading : ui(language, 'heading')}</h2>
        {!compact && <p>{ui(language, 'intro')}</p>}
      </div>
      <div
        className="role-tabs"
        role="tablist"
        aria-label="Participant"
        lang="en"
        onKeyDown={(event) => {
          if (busy || voice.busy) return;
          const currentIndex = roles.indexOf(role);
          const next =
            event.key === 'Home'
              ? 'outgoing'
              : event.key === 'End'
                ? 'incoming'
                : event.key === 'ArrowLeft'
                  ? roles[(currentIndex + roles.length - 1) % roles.length]
                  : event.key === 'ArrowRight'
                    ? roles[(currentIndex + 1) % roles.length]
                    : undefined;
          if (!next) return;
          event.preventDefault();
          setRole(next);
        }}
      >
        <button
          type="button"
          role="tab"
          id="composer-role-outgoing"
          lang={language}
          aria-selected={role === 'outgoing'}
          aria-controls="composer-panel-outgoing"
          tabIndex={role === 'outgoing' ? 0 : -1}
          aria-label={ui(language, 'outgoing')}
          disabled={voice.busy || busy}
          onClick={() => setRole('outgoing')}
        >
          {compact && language === 'en-IN' ? 'Instructions' : ui(language, 'outgoing')}
        </button>
        <button
          type="button"
          role="tab"
          id="composer-role-incoming"
          lang={language}
          aria-selected={role === 'incoming'}
          aria-controls="composer-panel-incoming"
          tabIndex={role === 'incoming' ? 0 : -1}
          aria-label={
            compact && language === 'en-IN'
              ? `Reply · ${ui(language, 'incoming')}`
              : ui(language, 'incoming')
          }
          disabled={voice.busy || busy}
          onClick={() => setRole('incoming')}
        >
          {compact && language === 'en-IN' ? 'Reply' : ui(language, 'incoming')}
        </button>
      </div>
      <div className="participant-row">
        {!compact && (
          <>
            <div className={`avatar ${role}`} aria-hidden="true">
              {name.slice(0, 1).toUpperCase()}
            </div>
            <span>
              <strong>{name}</strong>
              <span className="muted">
                {' '}
                · {ui(language, role === 'outgoing' ? 'sender' : 'receiver')}
              </span>
            </span>
          </>
        )}
        <div className="language-control">
          <button
            ref={languageButton}
            className="button button-small"
            type="button"
            aria-haspopup="listbox"
            aria-expanded={menu}
            aria-controls={menu ? 'spoken-language-menu' : undefined}
            disabled={voice.busy || busy}
            onClick={() => (menu ? closeLanguages() : openLanguages())}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                openLanguages();
              }
            }}
          >
            {LANGUAGE_LABELS[language]}
            <ChevronDown size={15} />
          </button>
          {menu && (
            <>
              <button
                className="menu-dismiss"
                aria-label="Close language options"
                lang="en"
                tabIndex={-1}
                onClick={closeLanguages}
              />
              <div
                className="language-menu"
                id="spoken-language-menu"
                role="listbox"
                aria-label="Spoken language"
                lang="en"
              >
                {Object.entries(LANGUAGE_LABELS).map(([value, label], index) => (
                  <button
                    ref={(node) => {
                      languageOptions.current[index] = node;
                    }}
                    key={value}
                    type="button"
                    role="option"
                    lang={value}
                    aria-selected={language === value}
                    tabIndex={languageFocus === index ? 0 : -1}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        const direction = event.key === 'ArrowDown' ? 1 : -1;
                        setLanguageFocus(
                          (current) =>
                            (current + direction + languageValues.length) % languageValues.length,
                        );
                      } else if (event.key === 'Home' || event.key === 'End') {
                        event.preventDefault();
                        setLanguageFocus(event.key === 'Home' ? 0 : languageValues.length - 1);
                      } else if (event.key === 'Escape') {
                        event.preventDefault();
                        closeLanguages();
                      } else if (event.key === 'Tab') {
                        window.setTimeout(() => setMenu(false), 0);
                      }
                    }}
                    onClick={() => {
                      setLanguage(value as Language);
                      setAudioUrl('');
                      onAudio(null);
                      closeLanguages();
                    }}
                  >
                    {label}
                    {language === value && <Check size={15} />}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      <div
        className="composer-panel"
        id={`composer-panel-${role}`}
        role="tabpanel"
        aria-labelledby={`composer-role-${role}`}
      >
        {role === 'incoming' && exampleTools?.(voice.busy || busy)}
        {scope && (
          <div className="scope-note">
            {scopeQuestion ? (
              <span id={`${role}-scope-question`} data-testid="scope-question">
                {scopeQuestion}
              </span>
            ) : (
              <span>
                {ui(language, 'clarifyTitle')}: <strong>{scope}</strong>
              </span>
            )}
            <button
              type="button"
              disabled={voice.busy || busy}
              onClick={clearScope}
              aria-label="Clear clarification target"
              lang="en"
            >
              <X size={14} />
            </button>
          </div>
        )}
        <label className="sr-only" htmlFor={`${role}-transcript`}>
          {ui(language, role === 'incoming' ? 'incoming' : 'outgoing')}
        </label>
        {draftUnchecked && compact && (
          <p className="draft-status" data-testid="draft-status" role="status">
            <span aria-hidden="true" />
            {language === 'hi-IN'
              ? 'यह जवाब अभी जाँचा नहीं गया'
              : language === 'mr-IN'
                ? 'हे उत्तर अजून तपासलेले नाही'
                : 'Draft not checked'}
          </p>
        )}
        <textarea
          ref={textArea}
          id={`${role}-transcript`}
          data-testid={`${role}-transcript`}
          value={text}
          lang={language}
          aria-describedby={scope && scopeQuestion ? `${role}-scope-question` : undefined}
          onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}
          onChange={(event) => {
            setText(event.target.value);
            setAudioUrl('');
            onAudio(null);
          }}
          placeholder={
            role === 'incoming'
              ? ui(language, scope ? 'itemHint' : 'inputHint')
              : ui(language, 'outgoingHint')
          }
          rows={compact ? 3 : 4}
          maxLength={4000}
          disabled={busy || voice.busy}
          spellCheck={false}
        />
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
        {voice.finalizing && (
          <p className="capture-note" data-testid="capture-status" role="status">
            {ui(language, 'finishing')}
          </p>
        )}
        {audioUrl && (
          <div className="recording-playback">
            <Volume2 size={15} />
            <audio
              src={audioUrl}
              controls
              preload="metadata"
              aria-label="Latest recording"
              lang="en"
            />
            <button
              type="button"
              className="icon-button"
              aria-label="Discard recording"
              lang="en"
              onClick={() => {
                setAudioUrl('');
                onAudio(null);
              }}
            >
              <X size={16} />
            </button>
          </div>
        )}
        <div className="composer-actions">
          <button
            type="button"
            className={`button ${voice.recording || (!compact && !text.trim()) ? 'button-primary' : 'button-record'} ${voice.recording ? 'button-recording' : ''}`}
            data-testid="record-voice"
            disabled={busy || voice.starting || voice.finalizing || !voice.canRecord}
            onClick={() => {
              if (voice.recording) voice.stop();
              else {
                stopSpeechOutput();
                setAudioUrl('');
                onAudio(null);
                void voice.start();
              }
            }}
            aria-label={
              voice.finalizing
                ? ui(language, 'finishing')
                : language === 'en-IN'
                  ? voice.recording
                    ? 'Stop recording'
                    : 'Record voice'
                  : ui(language, voice.recording ? 'stop' : 'record')
            }
          >
            {voice.starting || voice.finalizing ? (
              <LoaderCircle className="spin" size={18} />
            ) : voice.recording ? (
              <Square size={15} fill="currentColor" />
            ) : (
              <Mic size={19} />
            )}
            {voice.recording
              ? `${ui(language, 'stop')} · ${Math.floor(voice.seconds / 60)}:${String(voice.seconds % 60).padStart(2, '0')}`
              : ui(language, voice.finalizing ? 'finishing' : 'record')}
          </button>
          <button
            type="button"
            className={`button ${compact || text.trim() ? 'button-primary' : ''}`}
            data-testid={role === 'incoming' ? 'check-readback' : 'review-instructions'}
            disabled={busy || voice.busy || !text.trim()}
            onClick={onSubmit}
          >
            {busy ? <LoaderCircle className="spin" size={17} /> : null}
            {busy
              ? ui(language, role === 'incoming' ? 'checking' : 'reviewing')
              : compact && role === 'incoming' && language === 'en-IN'
                ? 'Check reply'
                : ui(language, role === 'incoming' ? 'check' : 'review')}
            <ArrowRight size={17} />
          </button>
        </div>
        <p className="sr-only" role="status" data-testid="check-progress">
          {busy ? ui(language, role === 'incoming' ? 'checking' : 'reviewing') : ''}
        </p>
        {compact ? (
          <details className="capture-help">
            <summary>
              {language === 'hi-IN'
                ? 'आवाज़ और गोपनीयता'
                : language === 'mr-IN'
                  ? 'आवाज आणि गोपनीयता'
                  : 'Voice & privacy'}
            </summary>
            <p className="capture-note">{ui(language, 'captureNote')}</p>
          </details>
        ) : (
          <p className="capture-note">{ui(language, 'captureNote')}</p>
        )}
        {!voice.canRecord && <p className="capture-note">{ui(language, 'unavailable')}</p>}
      </div>
      <div
        id={`composer-panel-${inactiveRole}`}
        role="tabpanel"
        aria-labelledby={`composer-role-${inactiveRole}`}
        hidden
      />
    </section>
  );
}
