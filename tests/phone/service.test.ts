import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  confirmItem,
  createDemoHandover,
  DEMO_TRANSCRIPTS,
  parseTranscript,
  reviseItem,
  submitReadback,
} from '../../src/domain/index';
import type { HandoverState, Language, ParsedTranscript } from '../../src/domain/types';
import type { PhoneMode, PhoneSession } from '../../src/phone/types';
import { PhoneService, type PhoneInterpreter } from '../../server/phone/service';
import { PhoneStore } from '../../server/phone/store';

const stores = new Set<PhoneStore>();
const temporaryDirectories = new Set<string>();
const confirmation: Record<Language, string> = {
  'en-IN': 'confirm handover',
  'hi-IN': 'हैंडओवर की पुष्टि करें',
  'mr-IN': 'हँडओव्हरची पुष्टी करा',
};

afterEach(() => {
  for (const store of stores) store.close();
  stores.clear();
  for (const directory of temporaryDirectories) rmSync(directory, { recursive: true, force: true });
  temporaryDirectories.clear();
});

function makeStore(path = ':memory:'): PhoneStore {
  const store = new PhoneStore(path);
  stores.add(store);
  return store;
}

function open(
  options: {
    mode?: PhoneMode;
    plan?: HandoverState;
    interpreter?: PhoneInterpreter;
  } = {},
) {
  const store = makeStore();
  const service = new PhoneService(store, options.interpreter);
  const plan = options.plan ?? createDemoHandover();
  const { session, accessKey } = service.create(plan, options.mode ?? 'rehearsal');
  if (session.mode === 'live') service.startCall(session.id, 'call-first');
  return { store, service, plan, accessKey, session: service.get(session.id) };
}

function expectUnconfirmed(session: PhoneSession) {
  expect(session.outcome).not.toBe('confirmed');
  expect(session.state.confirmations).toEqual({});
  expect(session.comparisons.every((item) => !item.confirmed)).toBe(true);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

const interpretLocally: PhoneInterpreter = async ({ text, state, utteranceId, language }) =>
  parseTranscript({ text, role: 'incoming', language, items: state.items, utteranceId });

async function explainAndConfirm(service: PhoneService, session: PhoneSession, text?: string) {
  const explained = await service.transcript(
    session.id,
    text ?? DEMO_TRANSCRIPTS[session.language].corrected,
    'explanation',
    session.version,
  );
  expect(explained.outcome).toBe('awaiting-confirmation');
  return service.transcript(
    session.id,
    confirmation[session.language],
    'acknowledgment',
    session.version,
  );
}

describe('phone handover content and acknowledgment', () => {
  it.each(['en-IN', 'hi-IN', 'mr-IN'] as Language[])(
    'accepts a supported natural paraphrase, then requires a separate acknowledgment (%s)',
    async (language) => {
      const { service, session } = open({ plan: createDemoHandover(language) });
      const explanation = await service.transcript(
        session.id,
        DEMO_TRANSCRIPTS[language].harmless,
        'paraphrase',
        session.version,
      );
      expect(explanation.outcome).toBe('awaiting-confirmation');
      expect(explanation.comparisons.every((item) => item.status === 'agreement')).toBe(true);
      expectUnconfirmed(explanation);

      const accepted = await service.transcript(
        session.id,
        confirmation[language],
        'explicit-ack',
        session.version,
      );
      expect(accepted.outcome).toBe('confirmed');
      expect(accepted.comparisons.every((item) => item.confirmed && !item.stale)).toBe(true);
      expect(Object.keys(accepted.state.confirmations).sort()).toEqual(['J1', 'J2', 'NAGPUR']);
    },
  );

  it.each(['en-IN', 'hi-IN', 'mr-IN'] as Language[])(
    'does not approve the all-ten dispatch error (%s)',
    async (language) => {
      const { service, session, plan } = open({ plan: createDemoHandover(language) });
      const result = await service.transcript(
        session.id,
        DEMO_TRANSCRIPTS[language].mistaken,
        'wrong-hold',
        session.version,
      );
      expect(result.outcome).toBe('needs-clarification');
      expect(result.comparisons.find((item) => item.itemId === 'J1')?.status).toBe('contradiction');
      expect(result.comparisons.find((item) => item.itemId === 'J2')?.status).toBe('contradiction');
      expectUnconfirmed(result);
      expect(result.state.items).toEqual(plan.items);
      expect(result.currentPrompt.trim().length).toBeGreaterThan(30);
      expect(result.currentPrompt).not.toContain('undefined');
    },
  );

  it.each([
    [
      'wrong quantity',
      'I will send seven Nagpur parcels after 3 PM. I will hold two Joshi parcels until the address is confirmed.',
      'NAGPUR',
      'quantity',
    ],
    [
      'too early',
      'I will send eight Nagpur parcels after 2 PM. I will hold two Joshi parcels until the address is confirmed.',
      'NAGPUR',
      'notBefore',
    ],
    [
      'missing time',
      'I will send eight Nagpur parcels. I will hold two Joshi parcels until the address is confirmed.',
      'NAGPUR',
      'notBefore',
    ],
    [
      'missing hold condition',
      'I will send eight Nagpur parcels after 3 PM. I will hold two Joshi parcels.',
      'J1',
      'condition',
    ],
    ['missing held group', 'I will send eight Nagpur parcels after 3 PM.', 'J1', null],
  ])(
    'keeps %s unresolved and cannot bypass it with the confirmation command',
    async (_, text, itemId, field) => {
      const { service, session } = open();
      const result = await service.transcript(
        session.id,
        text!,
        'unsafe-explanation',
        session.version,
      );
      expect(result.outcome).toBe('needs-clarification');
      const comparison = result.comparisons.find((item) => item.itemId === itemId);
      if (field) expect(comparison?.findings.some((finding) => finding.field === field)).toBe(true);
      else expect(comparison?.status).toBe('omission');
      expectUnconfirmed(result);
      const attempted = await service.transcript(
        session.id,
        'confirm handover',
        'premature-ack',
        session.version,
      );
      expectUnconfirmed(attempted);
    },
  );

  it('does not inherit an acknowledgment from a browser or a prior recipient', () => {
    let plan = submitReadback(createDemoHandover(), DEMO_TRANSCRIPTS['en-IN'].corrected);
    plan = plan.items.reduce((state, item) => confirmItem(state, item.id), plan);
    expect(Object.keys(plan.confirmations)).toHaveLength(3);
    const { session } = open({ plan });
    expect(session.outcome).toBe('pending');
    expect(session.state.readbacks).toEqual({});
    expectUnconfirmed(session);
  });

  it.each([
    'yes',
    'okay',
    'do not confirm handover',
    'can I confirm handover?',
    'confirm handover?',
    'confirm handover？',
  ])(
    'does not treat ambiguous, negative, or questioning language as explicit consent: %s',
    async (text) => {
      const { service, session } = open();
      await service.transcript(
        session.id,
        DEMO_TRANSCRIPTS['en-IN'].corrected,
        'explanation',
        session.version,
      );
      const result = await service.transcript(session.id, text, 'not-consent', session.version);
      expectUnconfirmed(result);
    },
  );

  it('uses the newest complete explanation rather than an earlier correct account', async () => {
    const { service, session } = open();
    await service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected,
      'first-account',
      session.version,
    );
    const changed = await service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].mistaken,
      'second-account',
      session.version,
    );
    expect(changed.outcome).toBe('needs-clarification');
    expectUnconfirmed(changed);
    expectUnconfirmed(
      await service.transcript(session.id, 'confirm handover', 'ack-wrong-plan', session.version),
    );
  });

  it('handles explicit acknowledgment without asking a model to infer consent', async () => {
    let interpretations = 0;
    const interpreter: PhoneInterpreter = async (input) => {
      interpretations++;
      return interpretLocally(input);
    };
    const { service, session } = open({ mode: 'live', interpreter });
    expect((await explainAndConfirm(service, session)).outcome).toBe('confirmed');
    expect(interpretations).toBe(1);
  });
});

describe('turn identity, publication revisions, and call lifecycle', () => {
  it('replays an identical turn without duplicating evidence or re-running interpretation', async () => {
    let interpretations = 0;
    const { service, session } = open({
      mode: 'live',
      interpreter: async (input) => {
        interpretations++;
        return interpretLocally(input);
      },
    });
    const first = await service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected,
      'retryable-turn',
      session.version,
    );
    const replay = await service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected,
      'retryable-turn',
      session.version,
    );
    expect(replay).toEqual(first);
    expect(interpretations).toBe(1);
    await expect(
      service.transcript(
        session.id,
        DEMO_TRANSCRIPTS['en-IN'].mistaken,
        'retryable-turn',
        session.version,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(service.get(session.id)).toEqual(first);
  });

  it('replays confirmation idempotently without another confirmation event', async () => {
    const { service, session } = open();
    const first = await explainAndConfirm(service, session);
    const replay = await service.transcript(
      session.id,
      'confirm handover',
      'acknowledgment',
      session.version,
    );
    expect(replay).toEqual(first);
    expect(replay.state.events.filter((event) => event.type === 'item-confirmed')).toHaveLength(3);
  });

  it('reopens the published phone plan after a change and rejects the old version', async () => {
    const { service, session, plan } = open();
    await explainAndConfirm(service, session);
    const updated = service.update(
      session.id,
      reviseItem(plan, 'NAGPUR', { notBefore: '16:00' }),
      session.version,
    );
    expect(updated.version).toBe(session.version + 1);
    expect(updated.outcome).toBe('pending');
    expect(updated.state.readbacks).toEqual({});
    expectUnconfirmed(updated);
    await expect(
      service.transcript(session.id, 'confirm handover', 'stale-ack', session.version),
    ).rejects.toMatchObject({ status: 409 });
    const oldContent = await service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected,
      'outdated-words',
      updated.version,
    );
    expect(oldContent.outcome).toBe('needs-clarification');
    expectUnconfirmed(oldContent);
    const corrected = await service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected.replace('3 PM', '4 PM'),
      'new-words',
      updated.version,
    );
    expect(corrected.outcome).toBe('awaiting-confirmation');
    const confirmed = await service.transcript(
      session.id,
      'confirm handover',
      'new-ack',
      updated.version,
    );
    expect(confirmed.outcome).toBe('confirmed');
    expect(confirmed.state.confirmations.NAGPUR?.itemRevision).toBe(
      updated.state.items[0]?.revision,
    );
  });

  it('does not reopen an unchanged publication or import browser acknowledgments as phone evidence', async () => {
    const { service, session, plan } = open();
    const confirmed = await explainAndConfirm(service, session);
    let browserCopy = submitReadback(plan, DEMO_TRANSCRIPTS['en-IN'].corrected);
    browserCopy = browserCopy.items.reduce(
      (state, item) => confirmItem(state, item.id),
      browserCopy,
    );
    expect(service.update(session.id, browserCopy, session.version)).toEqual(confirmed);
  });

  it('cannot replace a session with another handover or use a stale publisher version', () => {
    const { service, session, plan } = open();
    expect(() => service.update(session.id, createDemoHandover(), session.version)).toThrow(
      /another handover/,
    );
    service.update(session.id, reviseItem(plan, 'NAGPUR', { quantity: 7 }), session.version);
    expect(() => service.update(session.id, plan, session.version)).toThrow(/changed/);
  });

  it('rejects a rolled-back item revision even when the publisher knows the current phone version', () => {
    const { service, session, plan } = open();
    const updated = service.update(
      session.id,
      reviseItem(plan, 'NAGPUR', { quantity: 7 }),
      session.version,
    );
    expect(() => service.update(session.id, plan, updated.version)).toThrow();
    expect(service.get(session.id)).toEqual(updated);
    expect(service.get(session.id).state.items[0]?.quantity).toBe(7);
  });

  it('rejects different instruction content reusing an existing item revision', () => {
    const { service, session, plan } = open();
    const revisedPlan = reviseItem(plan, 'NAGPUR', { quantity: 7 });
    const updated = service.update(session.id, revisedPlan, session.version);
    const inconsistent = structuredClone(revisedPlan);
    inconsistent.items[0]!.quantity = 9;
    expect(() => service.update(session.id, inconsistent, updated.version)).toThrow();
    expect(service.get(session.id)).toEqual(updated);
  });

  it('requires a connected physical call for live-mode transcripts', async () => {
    const service = new PhoneService(makeStore(), interpretLocally);
    const { session } = service.create(createDemoHandover(), 'live');
    await expect(
      service.transcript(
        session.id,
        DEMO_TRANSCRIPTS['en-IN'].corrected,
        'before-call',
        session.version,
      ),
    ).rejects.toMatchObject({ status: 409 });
    const ringing = service.calling(session.id, 'request-first');
    await expect(
      service.transcript(
        session.id,
        DEMO_TRANSCRIPTS['en-IN'].corrected,
        'while-ringing',
        session.version,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expectUnconfirmed(service.get(session.id));
    expect(ringing.lastCallRequestId).toBe('request-first');
  });

  it('cannot acknowledge after disconnecting before confirmation', async () => {
    const { service, session } = open({ mode: 'live', interpreter: interpretLocally });
    await service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected,
      'explanation',
      session.version,
    );
    service.ended(session.id);
    await expect(
      service.transcript(session.id, 'confirm handover', 'too-late', session.version),
    ).rejects.toMatchObject({ status: 409 });
    const ended = service.get(session.id);
    expect(ended.status).toBe('ended');
    expectUnconfirmed(ended);
  });

  it('starts a new call with a new generation and without the previous caller acknowledgment', async () => {
    const { service, session } = open({ mode: 'live', interpreter: interpretLocally });
    await explainAndConfirm(service, session);
    service.ended(session.id);
    const ringing = service.calling(session.id, 'request-second');
    expect(ringing.outcome).toBe('pending');
    expectUnconfirmed(ringing);
    service.startCall(session.id, 'call-second');
    const reconnected = service.get(session.id);
    expect(reconnected.status).toBe('connected');
    expect(reconnected.version).toBeGreaterThan(session.version);
    expect(reconnected.outcome).toBe('pending');
    expectUnconfirmed(reconnected);
    await expect(
      service.transcript(session.id, 'confirm handover', 'old-call-ack', session.version),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('does not reset evidence on a repeated start callback, or allow another simultaneous call', async () => {
    const { service, session } = open({ mode: 'live', interpreter: interpretLocally });
    const confirmed = await explainAndConfirm(service, session);
    service.startCall(session.id, 'call-first');
    expect(service.get(session.id)).toEqual(confirmed);
    expect(() => service.startCall(session.id, 'another-active-call')).toThrow(/already/);
    expect(service.get(session.id)).toEqual(confirmed);
  });
});

describe('interpretation that completes after the world changes', () => {
  function delayedCall() {
    const pending = deferred<ParsedTranscript>();
    let supplied: Parameters<PhoneInterpreter>[0] | undefined;
    const context = open({
      mode: 'live',
      interpreter: async (input) => {
        supplied = input;
        return pending.promise;
      },
    });
    const finish = async () => {
      expect(supplied).toBeDefined();
      pending.resolve(await interpretLocally(supplied!));
    };
    return { ...context, finish };
  }

  it('rejects a delayed interpretation after publishing revised instructions', async () => {
    const { service, session, plan, finish } = delayedCall();
    const checking = service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected,
      'slow-turn',
      session.version,
    );
    const rejected = expect(checking).rejects.toMatchObject({ status: 409 });
    const updated = service.update(
      session.id,
      reviseItem(plan, 'NAGPUR', { quantity: 7 }),
      session.version,
    );
    await finish();
    await rejected;
    expect(service.get(session.id)).toEqual(updated);
    expectUnconfirmed(updated);
  });

  it('rejects a delayed interpretation after a disconnect', async () => {
    const { service, session, finish } = delayedCall();
    const checking = service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected,
      'slow-turn',
      session.version,
    );
    const rejected = expect(checking).rejects.toMatchObject({ status: 409 });
    const ended = service.ended(session.id);
    await finish();
    await rejected;
    expect(service.get(session.id)).toEqual(ended);
    expectUnconfirmed(ended);
  });

  it('rejects the old call result even after a new caller has connected', async () => {
    const { service, session, finish } = delayedCall();
    const checking = service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected,
      'old-call-turn',
      session.version,
    );
    const rejected = expect(checking).rejects.toMatchObject({ status: 409 });
    service.ended(session.id);
    service.startCall(session.id, 'replacement-call');
    const replacement = service.get(session.id);
    await finish();
    await rejected;
    expect(service.get(session.id)).toEqual(replacement);
    expectUnconfirmed(replacement);
  });

  it('does not concurrently interpret another turn while the first remains unresolved', async () => {
    const { service, session, finish } = delayedCall();
    const first = service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected,
      'slow-turn',
      session.version,
    );
    await expect(
      service.transcript(
        session.id,
        DEMO_TRANSCRIPTS['en-IN'].mistaken,
        'overlapping-turn',
        session.version,
      ),
    ).rejects.toMatchObject({ status: 409 });
    await finish();
    const result = await first;
    expect(result.outcome).toBe('awaiting-confirmation');
    expect(result.turns.filter((turn) => turn.role === 'worker').map((turn) => turn.id)).toEqual([
      'slow-turn',
    ]);
  });

  it('rejects model output whose original words or speaker identity do not match the call', async () => {
    const { service, session } = open({
      mode: 'live',
      interpreter: async (input) => ({
        ...(await interpretLocally(input)),
        role: 'outgoing',
      }),
    });
    await expect(
      service.transcript(
        session.id,
        DEMO_TRANSCRIPTS['en-IN'].corrected,
        'misbound',
        session.version,
      ),
    ).rejects.toMatchObject({ status: 502 });
    expect(service.get(session.id).state.readbacks).toEqual({});
    expectUnconfirmed(service.get(session.id));
  });
});

describe('phone session persistence and owner access', () => {
  it('persists the exact acknowledged version and owner key across a database reopen', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'vakya-phone-test-'));
    temporaryDirectories.add(directory);
    const file = join(directory, 'sessions.sqlite');
    const store = makeStore(file);
    const service = new PhoneService(store);
    const { session, accessKey } = service.create(createDemoHandover(), 'rehearsal');
    const confirmed = await explainAndConfirm(service, session);
    expect(store.authorized(session.id, accessKey)).toBe(true);
    expect(store.authorized(session.id, 'different-key')).toBe(false);
    expect(store.authorized(session.id, undefined)).toBe(false);
    expect(store.authorized('different-session', accessKey)).toBe(false);
    store.close();
    stores.delete(store);

    const reopened = makeStore(file);
    const restored = new PhoneService(reopened).get(session.id);
    expect(restored).toEqual(confirmed);
    expect(reopened.authorized(session.id, accessKey)).toBe(true);
    expect(restored.outcome).toBe('confirmed');
    expect(restored.comparisons.every((item) => item.confirmed)).toBe(true);
    restored.state.items[0]!.quantity = 999;
    expect(reopened.get(session.id)?.state.items[0]?.quantity).toBe(8);
  });

  it('retains an outbound request identity after restart, including a failed request', () => {
    const directory = mkdtempSync(join(tmpdir(), 'vakya-phone-request-test-'));
    temporaryDirectories.add(directory);
    const file = join(directory, 'sessions.sqlite');
    const store = makeStore(file);
    const service = new PhoneService(store);
    const { session } = service.create(createDemoHandover(), 'live');
    service.calling(session.id, 'possibly-sent-request');
    service.ended(session.id, 'The provider response was interrupted.');
    store.close();
    stores.delete(store);

    const restored = new PhoneService(makeStore(file)).get(session.id);
    expect(restored.status).toBe('failed');
    expect(restored.lastCallRequestId).toBe('possibly-sent-request');
    expectUnconfirmed(restored);
  });
});

describe('final phone scope, cancellation, and restart boundaries', () => {
  it('allows one to three instructions and rejects empty or larger published plans', async () => {
    const { createHandover } = await import('../../src/domain/index');
    const service = new PhoneService(makeStore());
    const seed = createDemoHandover().items[0]!;
    const items = Array.from({ length: 4 }, (_, index) => ({
      ...seed,
      id: `ITEM-${index}`,
      label: `Item ${index}`,
      aliases: [],
      evidence: [],
    }));
    for (const count of [1, 3]) {
      const result = service.create(createHandover({ items: items.slice(0, count) }), 'live');
      expect(result.session.state.items).toHaveLength(count);
      expect(result.session.status).toBe('ready');
    }
    for (const count of [0, 4])
      expect(() =>
        service.create(createHandover({ items: items.slice(0, count) }), 'live'),
      ).toThrow(/between one and three/);
  });

  it('preflights an oversized spoken introduction before creating or replacing a session', async () => {
    const { createHandover } = await import('../../src/domain/index');
    const service = new PhoneService(makeStore());
    const seed = createDemoHandover().items[0]!;
    const plan = createHandover({
      items: Array.from({ length: 3 }, (_, index) => ({
        ...seed,
        id: `LONG-${index}`,
        label: `Item ${index}`,
        aliases: [],
        evidence: [],
      })),
    });
    const { session } = service.create(plan, 'live');
    const oversized = {
      ...plan,
      items: plan.items.map((item) => ({
        ...item,
        label: 'L'.repeat(160),
        condition: 'c'.repeat(300),
        owner: 'o'.repeat(300),
      })),
    };
    expect(() => service.create(oversized, 'live')).toThrow(/spoken introduction is too long/);
    expect(() => service.update(session.id, oversized, session.version)).toThrow(
      /spoken introduction is too long/,
    );
    expect(service.get(session.id)).toEqual(session);
  });

  it('does not commit a successful but cancelled in-flight interpretation', async () => {
    const controller = new AbortController();
    const pending = deferred<ParsedTranscript>();
    let supplied: Parameters<PhoneInterpreter>[0] | undefined;
    const { service, session } = open({
      mode: 'live',
      interpreter: async (input) => {
        supplied = input;
        return pending.promise;
      },
    });
    const before = service.get(session.id);
    const checking = service.transcript(
      session.id,
      DEMO_TRANSCRIPTS['en-IN'].corrected,
      'superseded-turn',
      session.version,
      controller.signal,
    );
    const rejected = expect(checking).rejects.toMatchObject({ status: 409 });
    expect(supplied?.signal).toBe(controller.signal);
    controller.abort();
    // Simulate a provider that resolves successfully despite cancellation.
    pending.resolve(await interpretLocally(supplied!));
    await rejected;
    expect(service.get(session.id)).toEqual(before);
    expectUnconfirmed(service.get(session.id));
  });

  it.each(['calling', 'connected'] as const)(
    'marks an interrupted %s session failed on startup while preserving its evidence',
    async (status) => {
      const directory = mkdtempSync(join(tmpdir(), 'vakya-phone-restart-test-'));
      temporaryDirectories.add(directory);
      const file = join(directory, 'sessions.sqlite');
      const store = makeStore(file);
      const service = new PhoneService(store, interpretLocally);
      const { session, accessKey } = service.create(createDemoHandover(), 'live');
      service.calling(session.id, 'interrupted-request', 'destination-hash');
      if (status === 'connected') {
        service.startCall(session.id, 'interrupted-call');
        const connected = service.get(session.id);
        await service.transcript(
          session.id,
          DEMO_TRANSCRIPTS['en-IN'].corrected,
          'before-restart',
          connected.version,
        );
      }
      const before = service.get(session.id);
      expect(before.status).toBe(status);
      store.close();
      stores.delete(store);

      const reopened = makeStore(file);
      const restored = new PhoneService(reopened).get(session.id);
      expect(restored.status).toBe('failed');
      expect(restored.version).toBe(before.version + 1);
      expect(restored.lastError).toMatch(/server restarted/i);
      expect(restored.state).toEqual(before.state);
      expect(restored.turns).toEqual(before.turns);
      expect(restored.outcome).toBe(before.outcome);
      expect(restored.callRequests).toEqual(before.callRequests);
      expect(reopened.authorized(session.id, accessKey)).toBe(true);
      await expect(
        new PhoneService(reopened).transcript(
          session.id,
          'confirm handover',
          'after-restart',
          restored.version,
        ),
      ).rejects.toMatchObject({ status: 409 });
      reopened.close();
      stores.delete(reopened);

      // The recovery transition itself is persisted, not repeated on every read/startup.
      expect(new PhoneService(makeStore(file)).get(session.id)).toEqual(restored);
    },
  );

  it('rejects an older dial request after a later request has already completed', () => {
    const service = new PhoneService(makeStore());
    const { session } = service.create(createDemoHandover(), 'live');
    service.calling(session.id, 'request-old', 'first-destination-hash');
    service.ended(session.id, 'Provider outcome unknown.');
    service.calling(session.id, 'request-new', 'second-destination-hash');
    const ended = service.ended(session.id);
    expect(ended.lastCallRequestId).toBe('request-new');
    expect(ended.callRequests?.map((request) => request.id)).toEqual([
      'request-old',
      'request-new',
    ]);
    expect(() => service.calling(session.id, 'request-old', 'first-destination-hash')).toThrow(
      /already reserved/,
    );
    expect(service.get(session.id)).toEqual(ended);
  });

  it('stops at forty reserved dial requests without evicting the oldest retry protection', () => {
    const service = new PhoneService(makeStore());
    const { session } = service.create(createDemoHandover(), 'live');
    for (let index = 0; index < 40; index++) {
      service.calling(session.id, `request-${index}`, 'same-destination-hash');
      service.ended(session.id);
    }
    const bounded = service.get(session.id);
    expect(bounded.callRequests).toHaveLength(40);
    expect(bounded.callRequests?.[0]?.id).toBe('request-0');
    expect(() => service.calling(session.id, 'request-40')).toThrow(/request limit/);
    expect(() => service.calling(session.id, 'request-0')).toThrow(/already reserved/);
    expect(service.get(session.id)).toEqual(bounded);
  });
});
