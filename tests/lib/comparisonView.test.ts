import { describe, expect, it } from 'vitest';
import {
  compareHandover,
  confirmItem,
  createDemoHandover,
  createHandover,
  DEMO_TRANSCRIPTS,
  recordReadback,
  releaseItem,
  removeItem,
  submitReadback,
} from '../../src/domain';
import type { HandoverState, Language } from '../../src/domain/types';
import { buildComparisonView } from '../../src/lib/comparisonView';

const view = (state: HandoverState) => buildComparisonView(state, compareHandover(state));
const corrected = (language: Language = 'en-IN') =>
  submitReadback(createDemoHandover(language), DEMO_TRANSCRIPTS[language].corrected, { language });

describe('visual projection of checked handovers', () => {
  it('keeps an unchecked plan neutral without inventing a receiver count or action', () => {
    const result = view(createDemoHandover());
    expect(result.hasCheckedReply).toBe(false);
    expect(result.checked).toEqual([]);
    expect(result.summary.status).toBe('waiting');
    expect(result.summary.confirmedItems).toBe(0);
    expect(
      result.approved.map((entry) => [entry.facts.action.value, entry.facts.quantity.value]),
    ).toEqual([
      ['dispatch', 8],
      ['hold', 2],
    ]);
  });

  it('counts one all-ten claim once although it is attached to three item readbacks', () => {
    const state = submitReadback(createDemoHandover(), DEMO_TRANSCRIPTS['en-IN'].mistaken);
    expect(Object.values(state.readbacks).map((readback) => readback.claims[0]?.quantity)).toEqual([
      10, 10, 10,
    ]);
    const result = view(state);
    expect(result.checked).toHaveLength(1);
    expect(result.checked[0]).toMatchObject({
      itemIds: ['NAGPUR', 'J1', 'J2'],
      status: 'different',
      glyphCount: 10,
      facts: {
        quantity: { kind: 'exact', value: 10 },
        action: { value: 'dispatch' },
        unit: { value: 'parcel' },
      },
    });
    expect(result.summary).toMatchObject({
      itemCount: 3,
      matchedItems: 1,
      confirmedItems: 0,
      unresolvedItems: 2,
    });
  });

  it.each(['en-IN', 'hi-IN', 'mr-IN'] as Language[])(
    'represents corrected %s claims as eight dispatch and one shared group of two holds',
    (language) => {
      const result = view(corrected(language));
      expect(result.checked).toHaveLength(2);
      expect(
        result.checked.map((entry) => [
          entry.facts.action.value,
          entry.facts.quantity.value,
          entry.glyphCount,
        ]),
      ).toEqual([
        ['dispatch', 8, 8],
        ['hold', 2, 2],
      ]);
      expect(result.summary.status).toBe('matches');
      expect(result.summary.confirmedItems).toBe(0);
      expect(result.checked.every((entry) => entry.status === 'matches')).toBe(true);
    },
  );

  it('keeps matching replies distinct from partial and complete confirmation', () => {
    let state = corrected();
    state = confirmItem(state, 'NAGPUR');
    expect(view(state).summary).toMatchObject({
      status: 'matches',
      matchedItems: 3,
      confirmedItems: 1,
    });
    state = confirmItem(confirmItem(state, 'J1'), 'J2');
    expect(view(state).summary).toMatchObject({
      status: 'confirmed',
      matchedItems: 3,
      confirmedItems: 3,
    });
    expect(view(state).checked.every((entry) => entry.status === 'confirmed')).toBe(true);
  });

  it('marks the old reply stale after a release and never assigns the old shared count to J2', () => {
    let state = corrected();
    for (const item of state.items) state = confirmItem(state, item.id);
    state = releaseItem(state, 'J1');
    const result = view(state);
    const changed = result.checked.find((entry) => entry.itemIds.includes('J1'))!;
    const remaining = result.checked.find((entry) => entry.itemIds.includes('J2'))!;
    expect(changed).toMatchObject({
      status: 'stale',
      glyphCount: null,
      readbackRevision: 1,
      currentRevision: 2,
    });
    expect(changed.facts.action.value).toBe('hold');
    expect(remaining).toMatchObject({
      itemIds: ['J2'],
      status: 'confirmed',
      glyphCount: null,
      facts: { quantity: { kind: 'shared', value: 2, itemIds: ['J1', 'J2'] } },
    });
    expect(result.summary).toMatchObject({ status: 'stale', confirmedItems: 2, staleItems: 1 });
    expect(
      result.approved.find((entry) => entry.itemIds.includes('J2'))?.facts.quantity.value,
    ).toBe(1);
  });

  it('breaks an old group after targeted repair instead of adding its total to the new reply', () => {
    const mistaken = submitReadback(createDemoHandover(), DEMO_TRANSCRIPTS['en-IN'].mistaken);
    const state = submitReadback(
      mistaken,
      'I will hold one parcel J1 until the address is confirmed.',
      { scopeItemIds: ['J1'] },
    );
    const result = view(state);
    expect(result.checked).toHaveLength(3);
    const old = result.checked.filter((entry) => !entry.itemIds.includes('J1'));
    expect(
      old.every(
        (entry) =>
          entry.facts.quantity.kind === 'shared' &&
          entry.facts.quantity.value === 10 &&
          entry.glyphCount === null,
      ),
    ).toBe(true);
    expect(
      result.checked
        .filter((entry) => entry.facts.quantity.kind === 'exact')
        .map((entry) => entry.facts.quantity.value),
    ).toEqual([1]);
  });

  it('shows a removed group member as no longer covered instead of allocating its old group total', () => {
    const result = view(removeItem(corrected(), 'J1'));
    expect(result.approved.some((entry) => entry.itemIds.includes('J1'))).toBe(false);
    const remaining = result.checked.find((entry) => entry.itemIds.includes('J2'))!;
    expect(remaining.status).toBe('not-stated');
    expect(remaining.facts.quantity).toMatchObject({ kind: 'missing', value: undefined });
    expect(remaining.glyphCount).toBeNull();
  });

  it('makes omitted timing and omitted items visible without borrowing the instruction values', () => {
    const result = view(submitReadback(createDemoHandover(), 'I will send eight Nagpur parcels.'));
    const nagpur = result.checked.find((entry) => entry.itemIds.includes('NAGPUR'))!;
    expect(nagpur.facts.notBefore).toEqual({ certainty: 'missing', value: undefined });
    expect(nagpur.attentionFields).toContain('notBefore');
    const joshi = result.checked.find((entry) => entry.itemIds.includes('J1'))!;
    expect(joshi.status).toBe('not-stated');
    expect(joshi.facts.action.value).toBeUndefined();
    expect(joshi.facts.quantity.value).toBeUndefined();
  });

  it('does not turn an uncertain amount into eight parcel glyphs', () => {
    const state = submitReadback(createDemoHandover(), 'I will send 8k Nagpur parcels after 3 PM.');
    const nagpur = view(state).checked.find((entry) => entry.itemIds.includes('NAGPUR'))!;
    expect(nagpur.status).toBe('uncertain');
    expect(nagpur.facts.quantity.kind).toBe('uncertain');
    expect(nagpur.facts.quantity.value).toBeUndefined();
    expect(nagpur.glyphCount).toBeNull();
  });

  it('keeps a custom unit and owner and never draws parcels for cartons', () => {
    const state = createHandover({
      items: [
        {
          id: 'BLUE',
          label: 'Blue stock',
          aliases: ['blue'],
          quantity: 12,
          unit: 'carton',
          action: 'pack',
          notBefore: null,
          condition: null,
          owner: 'Ravi',
        },
      ],
    });
    const result = view(submitReadback(state, 'Pack twelve blue cartons assigned to Ravi.'));
    expect(result.approved[0]?.facts.unit.value).toBe('carton');
    expect(result.checked[0]).toMatchObject({
      status: 'matches',
      glyphCount: null,
      facts: {
        quantity: { kind: 'exact', value: 12 },
        unit: { value: 'carton' },
        owner: { value: 'Ravi' },
        action: { value: 'pack' },
      },
    });
  });

  it('does not aggregate a combined claim across different approved units', () => {
    const state = createHandover({
      items: [
        {
          id: 'BLUE',
          label: 'Blue stock',
          aliases: ['blue'],
          quantity: 1,
          unit: 'carton',
          action: 'pack',
          notBefore: null,
          condition: null,
          owner: null,
        },
        {
          id: 'RED',
          label: 'Red stock',
          aliases: ['red'],
          quantity: 1,
          unit: 'parcel',
          action: 'pack',
          notBefore: null,
          condition: null,
          owner: null,
        },
      ],
    });
    const result = view(submitReadback(state, 'Pack all two cartons.'));
    expect(result.approved).toHaveLength(2);
    expect(result.checked).toHaveLength(2);
    expect(
      result.checked.every(
        (entry) => entry.facts.quantity.kind === 'shared' && entry.glyphCount === null,
      ),
    ).toBe(true);
    expect(result.summary.status).not.toBe('matches');
  });

  it('preserves a supported decimal quantity as numeric without drawing fractional parcels', () => {
    const initial = createHandover({
      items: [
        {
          id: 'BLUE',
          label: 'Blue stock',
          aliases: ['blue'],
          quantity: 1.5,
          unit: 'kg',
          action: 'pack',
          notBefore: null,
          condition: null,
          owner: null,
        },
      ],
    });
    const text = 'I will pack 1.5 kg of blue stock.';
    const utteranceId = 'model-decimal';
    const state = recordReadback(initial, {
      utteranceId,
      text,
      role: 'incoming',
      language: 'en-IN',
      parser: 'model',
      itemRevisions: { BLUE: 1 },
      issues: [],
      limitations: [],
      claims: [
        {
          id: 'decimal-claim',
          itemIds: ['BLUE'],
          action: 'pack',
          quantity: 1.5,
          unit: 'kg',
          uncertainFields: [],
          evidence: { utteranceId, text, start: 0, end: text.length },
        },
      ],
    });
    expect(compareHandover(state)[0]?.status).toBe('agreement');
    expect(view(state).checked[0]).toMatchObject({
      status: 'matches',
      glyphCount: null,
      facts: { quantity: { kind: 'exact', value: 1.5 }, unit: { value: 'kg' } },
    });
  });

  it('does not merge reused claim IDs whose facts differ', () => {
    const state = structuredClone(corrected());
    state.readbacks.J2!.claims[0]!.quantity = 3;
    const result = view(state);
    const joshi = result.checked.filter((entry) =>
      entry.itemIds.some((id) => id === 'J1' || id === 'J2'),
    );
    expect(joshi).toHaveLength(2);
    expect(joshi.map((entry) => entry.facts.quantity.value)).toEqual([2, 3]);
    expect(
      joshi.every((entry) => entry.facts.quantity.kind === 'shared' && entry.glyphCount === null),
    ).toBe(true);
  });

  it('does not sum repeated statements of the same shared quantity', () => {
    const state = submitReadback(
      createDemoHandover(),
      `${DEMO_TRANSCRIPTS['en-IN'].joshiCorrection} ${DEMO_TRANSCRIPTS['en-IN'].joshiCorrection}`,
    );
    const result = view(state);
    const joshi = result.checked.filter((entry) =>
      entry.itemIds.some((id) => id === 'J1' || id === 'J2'),
    );
    expect(joshi.every((entry) => entry.facts.quantity.value === 2)).toBe(true);
    expect(joshi.some((entry) => entry.facts.quantity.value === 4)).toBe(false);
  });

  it('keeps large quantities numeric instead of rendering an unbounded glyph list', () => {
    const state = createHandover({
      items: [
        {
          id: 'PUNE',
          label: 'Pune',
          aliases: ['Pune'],
          quantity: 1000,
          unit: 'parcel',
          action: 'dispatch',
          notBefore: null,
          condition: null,
          owner: null,
        },
      ],
    });
    expect(view(state).approved[0]).toMatchObject({
      facts: { quantity: { value: 1000 } },
      glyphCount: null,
    });
  });
});
