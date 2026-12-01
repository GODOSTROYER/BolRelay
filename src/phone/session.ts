import { compareHandover } from '../domain/engine.ts';
import { handoverStateSchema } from '../domain/schema.ts';
import type { PhoneSession } from './types.ts';

export type JsonObject = Record<string, unknown>;
export function jsonObject(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('The phone service returned an invalid response.');
  return value as JsonObject;
}

/** Validate transported or stored data before it can be displayed or offered to the board. */
export function readSession(value: unknown): PhoneSession {
  const entry = jsonObject(value);
  const state = handoverStateSchema.parse(entry.state);
  if (
    typeof entry.id !== 'string' ||
    !entry.id ||
    !['rehearsal', 'live'].includes(String(entry.mode)) ||
    !Number.isSafeInteger(entry.version) ||
    Number(entry.version) < 1 ||
    typeof entry.sourceInstructionKey !== 'string' ||
    typeof entry.currentPrompt !== 'string' ||
    !['ready', 'calling', 'connected', 'ended', 'failed'].includes(String(entry.status)) ||
    !['pending', 'needs-clarification', 'awaiting-confirmation', 'confirmed'].includes(
      String(entry.outcome),
    ) ||
    typeof entry.createdAt !== 'string' ||
    typeof entry.updatedAt !== 'string' ||
    !['en-IN', 'hi-IN', 'mr-IN'].includes(String(entry.language)) ||
    !Array.isArray(entry.turns)
  )
    throw new Error('The phone service returned an invalid session.');
  for (const value of entry.turns) {
    const turn = jsonObject(value);
    if (
      typeof turn.id !== 'string' ||
      typeof turn.text !== 'string' ||
      !['agent', 'worker'].includes(String(turn.role)) ||
      !['system', 'rehearsal', 'phone-asr'].includes(String(turn.source)) ||
      typeof turn.at !== 'string' ||
      !Number.isSafeInteger(turn.version)
    )
      throw new Error('The phone service returned an invalid transcript.');
  }
  return { ...entry, state, comparisons: compareHandover(state) } as unknown as PhoneSession;
}
