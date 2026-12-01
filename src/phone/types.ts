import type { HandoverState, ItemComparison, Language } from '../domain/types.ts';

export type PhoneMode = 'rehearsal' | 'live';
export type PhoneSpeechProvider = 'sarvam' | 'gnani';
export type PhoneStatus = 'ready' | 'calling' | 'connected' | 'ended' | 'failed';
export type PhoneOutcome =
  'pending' | 'needs-clarification' | 'awaiting-confirmation' | 'confirmed';

export interface PhoneTurn {
  id: string;
  role: 'agent' | 'worker';
  text: string;
  source: 'system' | 'rehearsal' | 'phone-asr';
  at: string;
  version: number;
}

export interface PhoneSession {
  id: string;
  mode: PhoneMode;
  version: number;
  sourceInstructionKey: string;
  state: HandoverState;
  language: Language;
  currentPrompt: string;
  status: PhoneStatus;
  outcome: PhoneOutcome;
  comparisons: ItemComparison[];
  turns: PhoneTurn[];
  createdAt: string;
  updatedAt: string;
  lastError?: string;
  providerRequestId?: string;
  callId?: string;
  lastCallRequestId?: string;
  callRequests?: { id: string; destinationHash: string; version: number }[];
}

export interface PhoneCapabilities {
  provider: 'vobiz';
  speechProvider: PhoneSpeechProvider | null;
  liveConfigured: boolean;
  rehearsalAvailable: boolean;
  requiresToken: boolean;
  reason?: string;
  missing: string[];
  invalid: string[];
  inboundNumber: string | null;
  parser: 'local-rules' | 'model';
}

/** A comparison key, not a credential. Evidence and incoming answers cannot change a plan. */
export function instructionKey(state: HandoverState): string {
  return JSON.stringify({
    id: state.id,
    title: state.title,
    outgoingName: state.outgoingName,
    incomingName: state.incomingName,
    language: state.language,
    participantLanguages: state.participantLanguages,
    items: state.items.map((item) => ({
      id: item.id,
      label: item.label,
      aliases: item.aliases,
      quantity: item.quantity,
      unit: item.unit,
      action: item.action,
      notBefore: item.notBefore,
      condition: item.condition,
      owner: item.owner,
      revision: item.revision,
    })),
    pendingSourceReview: (state.sourceReview ?? [])
      .filter((review) => !review.reviewed)
      .map((review) => [review.itemId, review.itemRevision, review.utteranceId]),
  });
}
