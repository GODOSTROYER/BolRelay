import { LoaderCircle, Square, Volume2, VolumeX } from 'lucide-react';
import type { Language } from '../domain/types';
import { useSpeechOutput } from '../hooks/useSpeechOutput';
import { ui } from '../lib/language';

export function SpeakButton({
  text,
  language,
  label,
  contextKey,
  testId,
  unavailable = 'button',
}: {
  text: string;
  language: Language;
  label?: string;
  contextKey: string;
  testId?: string;
  unavailable?: 'button' | 'note' | 'omit';
}) {
  const voice = useSpeechOutput(language, contextKey);
  if (!voice.available && unavailable === 'omit') return null;
  if (!voice.available && unavailable === 'note')
    return (
      <div className="spoken-control spoken-unavailable" data-testid={testId}>
        <VolumeX size={15} aria-hidden="true" />
        <p className="field-help">{ui(language, 'readInstead')}</p>
      </div>
    );
  return (
    <div className="spoken-control">
      <button
        type="button"
        className="button button-small"
        data-testid={testId}
        disabled={!voice.available || !text.trim()}
        onClick={() => (voice.speaking || voice.pending ? voice.stop() : voice.speak(text))}
      >
        {voice.pending ? (
          <LoaderCircle className="spin" size={16} />
        ) : voice.speaking ? (
          <Square size={15} />
        ) : (
          <Volume2 size={17} />
        )}
        {voice.speaking || voice.pending ? ui(language, 'stop') : (label ?? ui(language, 'listen'))}
      </button>
      {!voice.available && <p className="field-help">{ui(language, 'speechUnavailable')}</p>}
      {voice.error && (
        <p className="inline-error" role="status">
          {ui(language, 'speechFailed')}
        </p>
      )}
    </div>
  );
}
