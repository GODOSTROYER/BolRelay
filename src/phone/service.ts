import {
  compareHandover,
  confirmItem,
  pendingSourceReviewItemIds,
  recordReadback,
  restoreHandover,
  submitReadback,
} from '../domain/index.ts';
import type { HandoverState, Language, ParsedTranscript } from '../domain/types.ts';
import { describeInstruction, clarificationQuestion } from '../lib/language.ts';
import { instructionKey, type PhoneMode, type PhoneSession } from './types.ts';

/** Where sessions are kept. Implementations return copies, never a shared live object. */
export interface PhoneSessionStore {
  /** Returns the private access key, or an empty string when the store needs none. */
  create(session: PhoneSession): string;
  get(id: string): PhoneSession | undefined;
  save(session: PhoneSession): void;
}

export class PhoneError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type PhoneInterpreter = (input: {
  text: string;
  state: HandoverState;
  utteranceId: string;
  language: Language;
  signal?: AbortSignal;
}) => Promise<ParsedTranscript>;

const confirmationPhrases: Record<Language, string[]> = {
  'en-IN': ['confirm handover', 'confirm the handover'],
  'hi-IN': ['हैंडओवर की पुष्टि करें', 'हैंडओवर कन्फर्म', 'हैंडओवर की पुष्टि'],
  'mr-IN': ['हँडओव्हरची पुष्टी करा', 'हॅंडओव्हरची पुष्टी करा'],
};
const words = (value: string) =>
  value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .trim()
    .replace(/[.!?।]+$/u, '')
    .replace(/\s+/gu, ' ');
const copy: Record<
  Language,
  { intro: string; explain: string; match: string; done: string; changed: string }
> = {
  'en-IN': {
    intro:
      'This is Vakya, an AI handover assistant. Your recognized words are saved for this handover.',
    explain:
      'Explain the complete short plan in your own words, including quantities, times, and holds. Finish within twenty seconds, then pause or press hash.',
    match:
      'Your explanation matches the current instructions. To acknowledge this version, say confirm handover.',
    done: 'Your acknowledgment is saved for these instructions. A change will require a new explanation. Thank you.',
    changed:
      'The instructions have changed. The previous acknowledgment does not approve this version.',
  },
  'hi-IN': {
    intro: 'यह वाक्य का एआई हैंडओवर सहायक है। आपके पहचाने गए शब्द इस हैंडओवर के लिए सहेजे जाएंगे।',
    explain:
      'मात्रा, समय और रोके गए काम सहित पूरी छोटी योजना अपने शब्दों में बीस सेकंड के अंदर बताएं। फिर रुकें या हैश दबाएं।',
    match: 'आपकी योजना मौजूदा निर्देशों से मिलती है। इस संस्करण की पुष्टि के लिए कहें: हैंडओवर की पुष्टि करें।',
    done: 'इन निर्देशों की पुष्टि सहेज दी गई है। बदलाव होने पर नई योजना बतानी होगी। धन्यवाद।',
    changed: 'निर्देश बदल गए हैं। पिछली पुष्टि नए निर्देशों के लिए मान्य नहीं है।',
  },
  'mr-IN': {
    intro: 'हा वाक्यचा एआय हँडओव्हर सहाय्यक आहे. ओळखलेले शब्द या हँडओव्हरसाठी जतन केले जातील.',
    explain:
      'संख्या, वेळ आणि थांबवलेली कामे यांसह संपूर्ण छोटी योजना तुमच्या शब्दांत वीस सेकंदांच्या आत सांगा. नंतर थांबा किंवा हॅश दाबा.',
    match: 'तुमची योजना सध्याच्या सूचनांशी जुळते. या आवृत्तीची पुष्टी करण्यासाठी म्हणा: हँडओव्हरची पुष्टी करा.',
    done: 'या सूचनांची पुष्टी जतन केली आहे. बदल झाल्यावर नवीन योजना सांगावी लागेल. धन्यवाद.',
    changed: 'सूचना बदलल्या आहेत. मागील पुष्टी नवीन सूचनांना लागू होत नाही.',
  },
};

function cleanPlan(input: unknown): HandoverState {
  const state = restoreHandover(input);
  if (!state.items.length || state.items.length > 3)
    throw new PhoneError(400, 'Use between one and three instructions for this phone test.');
  if (pendingSourceReviewItemIds(state).length)
    throw new PhoneError(
      409,
      'Review the flagged source instructions before sharing them by phone.',
    );
  // An existing browser acknowledgment never counts as an explanation from this call.
  const clean = { ...state, readbacks: {}, confirmations: {} };
  if (introduction(clean).length > 2400 || introduction(clean, true).length > 2400)
    throw new PhoneError(
      400,
      'Shorten the instructions before sharing them. The spoken introduction is too long.',
    );
  return clean;
}

function introduction(state: HandoverState, changed = false): string {
  const language = state.participantLanguages.incoming;
  return [
    changed ? copy[language].changed : copy[language].intro,
    ...state.items.map((item) => describeInstruction(item, language)),
    copy[language].explain,
  ].join(' ');
}

/** Pure handover checks: the server uses them for calls, the browser for typed rehearsal. */
export class PhoneService<Store extends PhoneSessionStore = PhoneSessionStore> {
  private readonly busy = new Set<string>();
  constructor(
    readonly store: Store,
    private readonly interpreter?: PhoneInterpreter,
  ) {}

  create(input: unknown, mode: PhoneMode): { session: PhoneSession; accessKey: string } {
    const state = cleanPlan(input);
    const at = new Date().toISOString();
    const session: PhoneSession = {
      id: globalThis.crypto.randomUUID(),
      mode,
      version: 1,
      sourceInstructionKey: instructionKey(state),
      state,
      language: state.participantLanguages.incoming,
      currentPrompt: introduction(state),
      status: 'ready',
      outcome: 'pending',
      comparisons: compareHandover(state),
      turns: [],
      createdAt: at,
      updatedAt: at,
    };
    this.agentTurn(session);
    const accessKey = this.store.create(session);
    return { session, accessKey };
  }

  get(id: string): PhoneSession {
    const session = this.store.get(id);
    if (!session) throw new PhoneError(404, 'Phone session not found.');
    return session;
  }

  update(id: string, input: unknown, expectedVersion: number): PhoneSession {
    const session = this.get(id);
    this.checkVersion(session, expectedVersion);
    const state = cleanPlan(input);
    if (state.id !== session.state.id)
      throw new PhoneError(409, 'This session belongs to another handover.');
    if (instructionKey(state) === session.sourceInstructionKey) return session;
    for (const item of state.items) {
      const previous = session.state.items.find((entry) => entry.id === item.id);
      if (!previous) continue;
      const facts = (value: typeof item) =>
        JSON.stringify({ ...value, revision: 0, evidence: [], evidenceFields: [] });
      if (
        item.revision < previous.revision ||
        (facts(item) !== facts(previous) && item.revision <= previous.revision)
      )
        throw new PhoneError(
          409,
          'An older or unchanged item revision cannot replace newer instructions. Reload the latest plan.',
        );
    }
    session.state = state;
    session.sourceInstructionKey = instructionKey(state);
    session.language = state.participantLanguages.incoming;
    session.version++;
    session.comparisons = compareHandover(state);
    session.outcome = 'pending';
    session.currentPrompt = introduction(state, true);
    session.lastError = undefined;
    this.agentTurn(session);
    return this.save(session);
  }

  async transcript(
    id: string,
    text: string,
    utteranceId: string,
    expectedVersion: number,
    signal?: AbortSignal,
  ): Promise<PhoneSession> {
    if (signal?.aborted)
      throw new PhoneError(409, 'This speech turn was superseded. Explain the current plan again.');
    if (!text.trim() || text.length > 6000 || !/^[\w-]{1,120}$/u.test(utteranceId))
      throw new PhoneError(400, 'Provide an original explanation and a valid turn identifier.');
    let session = this.get(id);
    this.checkVersion(session, expectedVersion);
    const duplicate = session.turns.find((turn) => turn.id === utteranceId);
    if (duplicate) {
      if (
        duplicate.text !== text ||
        duplicate.role !== 'worker' ||
        duplicate.version !== expectedVersion
      )
        throw new PhoneError(409, 'That turn identifier was already used for different words.');
      return session;
    }
    if (session.status === 'ended' || session.status === 'failed')
      throw new PhoneError(409, 'This call has ended. Start a new call or rehearsal.');
    if (session.mode === 'live' && session.status !== 'connected')
      throw new PhoneError(409, 'A live explanation requires an authenticated connected call.');
    if (session.turns.length >= 118)
      throw new PhoneError(409, 'This test session reached its turn limit.');
    if (this.busy.has(id)) throw new PhoneError(409, 'An explanation is already being checked.');
    this.busy.add(id);
    try {
      const isConfirmation =
        !/[?？]/u.test(text) &&
        confirmationPhrases[session.language].some((phrase) => words(text) === phrase);
      if (isConfirmation && session.outcome === 'awaiting-confirmation') {
        if (
          !compareHandover(session.state).every(
            (item) => item.status === 'agreement' && !item.stale,
          )
        )
          throw new PhoneError(409, 'Explain the current plan before acknowledging it.');
        session.state = session.state.items.reduce(
          (state, item) =>
            confirmItem(
              state,
              item.id,
              `${state.incomingName} · ${session.mode === 'live' ? 'phone' : 'rehearsal'}`,
              item.revision,
            ),
          session.state,
        );
        session.outcome = 'confirmed';
        session.currentPrompt = copy[session.language].done;
      } else {
        let next: HandoverState;
        if (this.interpreter && session.mode === 'live') {
          const parsed = await this.interpreter({
            text,
            state: session.state,
            utteranceId,
            language: session.language,
            signal,
          });
          if (signal?.aborted)
            throw new PhoneError(
              409,
              'This speech turn was superseded. Explain the current plan again.',
            );
          session = this.get(id);
          this.checkVersion(session, expectedVersion);
          if (session.status !== 'connected')
            throw new PhoneError(409, 'The call ended while the explanation was being checked.');
          if (
            parsed.text !== text ||
            parsed.utteranceId !== utteranceId ||
            parsed.role !== 'incoming'
          )
            throw new PhoneError(
              502,
              'The interpretation did not preserve the original explanation.',
            );
          next = recordReadback(session.state, parsed, { mode: 'full' });
        } else {
          next = submitReadback(session.state, text, {
            language: session.language,
            utteranceId,
            mode: 'full',
          });
        }
        session.state = next;
        const checks = compareHandover(next);
        if (checks.every((item) => item.status === 'agreement' && !item.stale)) {
          session.outcome = 'awaiting-confirmation';
          session.currentPrompt = copy[session.language].match;
        } else {
          session.outcome = 'needs-clarification';
          const first = checks.find((item) => item.status !== 'agreement' || item.stale)!;
          const item = next.items.find((entry) => entry.id === first.itemId)!;
          session.currentPrompt = `${clarificationQuestion(item, first, session.language)} ${copy[session.language].explain}`;
        }
      }
      session.turns.push({
        id: utteranceId,
        role: 'worker',
        text,
        source: session.mode === 'live' ? 'phone-asr' : 'rehearsal',
        at: new Date().toISOString(),
        version: session.version,
      });
      session.comparisons = compareHandover(session.state);
      session.lastError = undefined;
      this.agentTurn(session);
      return this.save(session);
    } finally {
      this.busy.delete(id);
    }
  }

  startCall(id: string, callId: string): void {
    const session = this.get(id);
    if (session.mode !== 'live')
      throw new PhoneError(409, 'Rehearsals cannot receive carrier audio.');
    if (session.status === 'connected' && session.callId !== callId)
      throw new PhoneError(409, 'A call is already using this handover.');
    if (session.callId === callId) return;
    session.callId = callId;
    // A delayed result from a previous physical call cannot approve a reconnect.
    session.version++;
    session.state = cleanPlan(session.state);
    session.comparisons = compareHandover(session.state);
    session.outcome = 'pending';
    session.status = 'connected';
    session.lastError = undefined;
    session.currentPrompt = introduction(session.state);
    this.agentTurn(session);
    this.save(session);
  }

  calling(id: string, requestId: string, destinationHash = ''): PhoneSession {
    const session = this.get(id);
    if ((session.callRequests ?? []).some((request) => request.id === requestId))
      throw new PhoneError(
        409,
        'This call request was already reserved. It cannot be dialed again.',
      );
    if ((session.callRequests ?? []).length >= 40)
      throw new PhoneError(
        409,
        'This session reached its call request limit. Start a new test session.',
      );
    if (session.mode !== 'live' || session.status === 'calling' || session.status === 'connected')
      throw new PhoneError(409, 'A call is already active, or this is a rehearsal.');
    session.status = 'calling';
    session.lastCallRequestId = requestId;
    session.callRequests = [
      ...(session.callRequests ?? []),
      { id: requestId, destinationHash, version: session.version },
    ];
    session.state = cleanPlan(session.state);
    session.comparisons = compareHandover(session.state);
    session.outcome = 'pending';
    session.lastError = undefined;
    session.callId = undefined;
    session.providerRequestId = undefined;
    return this.save(session);
  }

  providerRequest(id: string, requestId: string): PhoneSession {
    const session = this.get(id);
    session.providerRequestId = requestId;
    return this.save(session);
  }

  ended(id: string, failed?: string): PhoneSession {
    const session = this.get(id);
    session.status = failed ? 'failed' : 'ended';
    session.lastError = failed;
    return this.save(session);
  }

  private checkVersion(session: PhoneSession, expected: number): void {
    if (session.version !== expected)
      throw new PhoneError(
        409,
        'Instructions changed. Listen to the current version and explain it again.',
      );
  }
  private agentTurn(session: PhoneSession): void {
    session.turns.push({
      id: `agent-${globalThis.crypto.randomUUID()}`,
      role: 'agent',
      text: session.currentPrompt,
      source: 'system',
      at: new Date().toISOString(),
      version: session.version,
    });
  }
  private save(session: PhoneSession): PhoneSession {
    session.updatedAt = new Date().toISOString();
    this.store.save(session);
    return session;
  }
}
