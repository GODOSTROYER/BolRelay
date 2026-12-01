import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoHandover, DEMO_TRANSCRIPTS, reviseItem } from '../../src/domain/index';
import type { HandoverState } from '../../src/domain/types';
import { Rehearsal } from '../../src/phone/rehearsal';
import type { PhoneSession } from '../../src/phone/types';
import { PhoneService } from '../../server/phone/service';
import { PhoneStore } from '../../server/phone/store';

class MemoryStorage {
  values = new Map<string, string>();
  full = false;
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.full) throw new Error('QuotaExceededError');
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

const wrong = 'I will send all ten parcels after 3 PM.';
const right = DEMO_TRANSCRIPTS['en-IN'].corrected;
const fetchSpy = vi.fn(() => Promise.reject(new Error('A rehearsal must not use the network.')));

beforeEach(() => {
  fetchSpy.mockClear();
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

function open(plan: HandoverState = createDemoHandover()) {
  const storage = new MemoryStorage();
  const rehearsal = new Rehearsal(plan.id, storage);
  const { session } = rehearsal.create(plan, 'rehearsal');
  return { plan, storage, rehearsal, session };
}

describe('typed rehearsal in the browser', () => {
  it('asks for clarification, then accepts the right plan, then an explicit confirmation', async () => {
    const { rehearsal, session } = open();
    const first = await rehearsal.transcript(session.id, wrong, 'turn-1', 1);
    expect(first.outcome).toBe('needs-clarification');
    expect(first.comparisons.some((item) => item.status === 'contradiction')).toBe(true);
    expect(first.currentPrompt).toContain('Joshi');

    const second = await rehearsal.transcript(session.id, right, 'turn-2', 1);
    expect(second.outcome).toBe('awaiting-confirmation');
    expect(second.state.confirmations).toEqual({});

    const third = await rehearsal.transcript(session.id, 'confirm handover', 'turn-3', 1);
    expect(third.outcome).toBe('confirmed');
    expect(Object.keys(third.state.confirmations).sort()).toEqual(['J1', 'J2', 'NAGPUR']);
    expect(third.turns.filter((turn) => turn.role === 'worker').map((turn) => turn.source)).toEqual(
      ['rehearsal', 'rehearsal', 'rehearsal'],
    );
  });

  it('does not accept a confirmation before a matching explanation', async () => {
    const { rehearsal, session } = open();
    const early = await rehearsal.transcript(session.id, 'confirm handover', 'turn-1', 1);
    expect(early.outcome).toBe('needs-clarification');
    expect(early.state.confirmations).toEqual({});
  });

  it('gives the same prompts and checks as the server service', async () => {
    const plan = createDemoHandover();
    const store = new PhoneStore(':memory:');
    const server = new PhoneService(store);
    const { session: remote } = server.create(plan, 'rehearsal');
    const { rehearsal, session: local } = open(plan);
    const visible = (session: PhoneSession) => ({
      version: session.version,
      prompt: session.currentPrompt,
      outcome: session.outcome,
      checks: session.comparisons.map((item) => [item.itemId, item.status, item.confirmed]),
      turns: session.turns.map((turn) => [turn.role, turn.text, turn.source]),
    });
    expect(visible(local)).toEqual(visible(remote));
    for (const [index, text] of [wrong, right, 'confirm handover'].entries())
      expect(
        visible(await rehearsal.transcript(local.id, text, `turn-${index}`, local.version)),
      ).toEqual(visible(await server.transcript(remote.id, text, `turn-${index}`, remote.version)));
    store.close();
  });

  it('checks a repeated turn once, and rejects reused identifiers and old versions', async () => {
    const { plan, rehearsal, session } = open();
    const first = await rehearsal.transcript(session.id, right, 'turn-1', 1);
    expect(await rehearsal.transcript(session.id, right, 'turn-1', 1)).toEqual(first);
    await expect(rehearsal.transcript(session.id, wrong, 'turn-1', 1)).rejects.toMatchObject({
      status: 409,
    });
    const updated = rehearsal.update(
      session.id,
      reviseItem(plan, 'NAGPUR', { notBefore: '16:00' }),
      1,
    );
    expect(updated).toMatchObject({ version: 2, outcome: 'pending' });
    await expect(
      rehearsal.transcript(session.id, 'confirm handover', 'turn-2', 1),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('continues the same session after a reload', async () => {
    const { plan, storage, rehearsal, session } = open();
    const before = await rehearsal.transcript(session.id, right, 'turn-1', 1);
    const reloaded = new Rehearsal(plan.id, storage);
    expect(reloaded.store.survivesReload).toBe(true);
    expect(reloaded.get(session.id)).toEqual(before);
    const done = await reloaded.transcript(session.id, 'confirm handover', 'turn-2', 1);
    expect(done.outcome).toBe('confirmed');
    expect(new Rehearsal(plan.id, storage).get(session.id)).toEqual(done);
  });

  it('keeps two tabs independent, even when one starts as a copy of the other', async () => {
    const { plan, storage, rehearsal, session } = open();
    const copy = new MemoryStorage();
    copy.values = new Map(storage.values);
    const duplicated = new Rehearsal(plan.id, copy);
    await rehearsal.transcript(session.id, right, 'turn-1', 1);
    await duplicated.transcript(session.id, wrong, 'turn-1', 1);
    expect(rehearsal.get(session.id).outcome).toBe('awaiting-confirmation');
    expect(duplicated.get(session.id).outcome).toBe('needs-clarification');
    expect(new Rehearsal(plan.id, storage).get(session.id).outcome).toBe('awaiting-confirmation');
    expect(new Rehearsal(plan.id, copy).get(session.id).outcome).toBe('needs-clarification');
  });

  it('keeps handovers in one tab apart', () => {
    const storage = new MemoryStorage();
    const [a, b] = [createDemoHandover(), createDemoHandover()];
    const one = new Rehearsal(a.id, storage);
    const two = new Rehearsal(b.id, storage);
    const first = one.create(a, 'rehearsal').session;
    const second = two.create(b, 'rehearsal').session;
    expect(() => two.get(first.id)).toThrow(/not found/);
    expect(new Rehearsal(b.id, storage).get(second.id)).toEqual(second);
    one.store.clear();
    expect(new Rehearsal(b.id, storage).get(second.id)).toEqual(second);
  });

  it('starts new sessions without a limit and keeps only the latest', () => {
    const { plan, storage, rehearsal } = open();
    for (let index = 0; index < 120; index++) {
      rehearsal.store.clear();
      expect(storage.values.size).toBe(0);
      expect(rehearsal.create(plan, 'rehearsal').session.outcome).toBe('pending');
    }
    expect(storage.values.size).toBe(1);
  });

  it('works in memory when storage is blocked or full, and never restores an older check', async () => {
    const plan = createDemoHandover();
    const blocked = new Rehearsal(plan.id, null);
    const { session } = blocked.create(plan, 'rehearsal');
    expect((await blocked.transcript(session.id, right, 'turn-1', 1)).outcome).toBe(
      'awaiting-confirmation',
    );
    expect(blocked.store.survivesReload).toBe(false);

    const { storage, rehearsal, session: kept, plan: other } = open();
    expect(rehearsal.store.survivesReload).toBe(true);
    await rehearsal.transcript(kept.id, right, 'turn-1', 1);
    storage.full = true;
    const latest = await rehearsal.transcript(kept.id, wrong, 'turn-2', 1);
    expect(rehearsal.get(kept.id)).toEqual(latest);
    expect(rehearsal.store.survivesReload).toBe(false);
    expect(() => new Rehearsal(other.id, storage).get(kept.id)).toThrow(/not found/);
  });

  it.each([
    ['broken text', () => '{'],
    ['another shape', () => '{"id":"x"}'],
    ['a live session', (raw: string) => raw.replace('"mode":"rehearsal"', '"mode":"live"')],
  ])('ignores saved data with %s', (_, damage) => {
    const { plan, storage, session } = open();
    const [[key, raw]] = [...storage.values] as [[string, string]];
    storage.values.set(key, damage(raw));
    expect(() => new Rehearsal(plan.id, storage).get(session.id)).toThrow(/not found/);
  });
});
