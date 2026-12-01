import type {
  ClaimField,
  HandoverItem,
  HandoverState,
  ItemComparison,
  ItemReadback,
  ParsedClaim,
  WorkAction,
} from '../domain/types.ts';

export type ComparisonViewStatus =
  'plan' | 'waiting' | 'not-stated' | 'uncertain' | 'stale' | 'different' | 'matches' | 'confirmed';

export interface VisualFact<T> {
  certainty: 'known' | 'missing' | 'uncertain';
  value: T | undefined;
}

export interface VisualQuantity {
  kind: 'exact' | 'shared' | 'missing' | 'uncertain';
  value: number | undefined;
  /** The quantity describes this entire set; a shared quantity must never be allocated per item. */
  itemIds: string[];
}

export interface VisualPlanFacts {
  quantity: VisualQuantity;
  unit: VisualFact<string>;
  action: VisualFact<WorkAction>;
  notBefore: VisualFact<string | null>;
  condition: VisualFact<string | null>;
  owner: VisualFact<string | null>;
}

export interface ComparisonLaneEntry {
  key: string;
  itemIds: string[];
  labels: string[];
  status: ComparisonViewStatus;
  facts: VisualPlanFacts;
  /** Missing/uncertain details that need an explicit chip even when their value is absent. */
  attentionFields: ClaimField[];
  /** A bounded, exact parcel count; null means the UI must not draw an allocated parcel count. */
  glyphCount: number | null;
  readbackRevision?: number;
  currentRevision?: number;
}

export interface ComparisonView {
  hasCheckedReply: boolean;
  approved: ComparisonLaneEntry[];
  checked: ComparisonLaneEntry[];
  summary: {
    status: ComparisonViewStatus;
    itemCount: number;
    matchedItems: number;
    confirmedItems: number;
    unresolvedItems: number;
    staleItems: number;
  };
}

const known = <T>(value: T): VisualFact<T> => ({ certainty: 'known', value });
const absent = <T>(): VisualFact<T> => ({ certainty: 'missing', value: undefined });
const unitKey = (unit: string) => unit.trim().toLowerCase();
const positiveQuantity = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;
const positiveInteger = (value: number | undefined): value is number =>
  positiveQuantity(value) && Number.isSafeInteger(value);
const sameIds = (left: string[], right: string[]) => {
  const sortedRight = [...right].sort();
  return (
    left.length === right.length && [...left].sort().every((id, index) => id === sortedRight[index])
  );
};

function glyphCount(facts: VisualPlanFacts, status: ComparisonViewStatus, fields: ClaimField[]) {
  if (
    status === 'stale' ||
    status === 'waiting' ||
    fields.includes('object') ||
    facts.quantity.kind !== 'exact' ||
    !positiveInteger(facts.quantity.value) ||
    facts.quantity.value > 12 ||
    facts.unit.certainty !== 'known' ||
    !['parcel', 'parcels'].includes(unitKey(facts.unit.value ?? '')) ||
    facts.action.certainty !== 'known'
  )
    return null;
  return facts.quantity.value;
}

function combinedStatus(statuses: ComparisonViewStatus[]): ComparisonViewStatus {
  if (!statuses.length || statuses.every((status) => status === 'waiting')) return 'waiting';
  if (statuses.every((status) => status === 'confirmed')) return 'confirmed';
  if (statuses.every((status) => status === 'matches' || status === 'confirmed')) return 'matches';
  if (statuses.includes('stale')) return 'stale';
  if (statuses.includes('different')) return 'different';
  if (statuses.includes('uncertain')) return 'uncertain';
  return 'not-stated';
}

function itemStatus(
  item: HandoverItem,
  readback: ItemReadback | undefined,
  result: ItemComparison | undefined,
  hasCheckedReply: boolean,
): ComparisonViewStatus {
  if (!readback) return hasCheckedReply ? 'not-stated' : 'waiting';
  if (readback.itemRevision !== item.revision || result?.stale) return 'stale';
  if (!result || result.itemRevision !== item.revision) return 'uncertain';
  if (result.status === 'agreement') return result.confirmed ? 'confirmed' : 'matches';
  if (result.status === 'contradiction') return 'different';
  return result.status === 'uncertainty' ? 'uncertain' : 'not-stated';
}

function approvedFacts(items: HandoverItem[]): VisualPlanFacts {
  const first = items[0]!;
  return {
    quantity: {
      kind: 'exact',
      value: items.reduce((sum, item) => sum + item.quantity, 0),
      itemIds: items.map((item) => item.id),
    },
    unit: known(first.unit),
    action: known(first.action),
    notBefore: known(first.notBefore),
    condition: known(first.condition),
    owner: known(first.owner),
  };
}

function consensus<T>(values: (T | undefined)[], uncertain: boolean): VisualFact<T> {
  if (!values.length) return uncertain ? { certainty: 'uncertain', value: undefined } : absent();
  const agree = values.every((value) => value === values[0]);
  if (uncertain || !agree) return { certainty: 'uncertain', value: agree ? values[0] : undefined };
  return values[0] === undefined ? absent() : known(values[0]);
}

function checkedFacts(
  readback: ItemReadback | undefined,
  results: ItemComparison[],
  wholeGroup: boolean,
): VisualPlanFacts {
  const claims = readback?.claims ?? [];
  const uncertain = new Set<ClaimField>([
    ...claims.flatMap((claim) => claim.uncertainFields),
    ...(readback?.issues.map((issue) => issue.field) ?? []),
    ...results.flatMap((result) =>
      result.findings
        .filter((finding) => finding.status === 'uncertainty')
        .map((finding) => finding.field),
    ),
  ]);
  const fact = <T>(field: ClaimField, values: (T | undefined)[]) =>
    consensus(values, uncertain.has(field));
  const quantity = fact(
    'quantity',
    claims.map((claim) => claim.quantity),
  );
  const quantityIds = claims[0]?.itemIds ?? [];
  const sameQuantityScope = claims.every((claim) => sameIds(claim.itemIds, quantityIds));
  const quantityKind =
    quantity.certainty === 'uncertain' ||
    !sameQuantityScope ||
    (quantity.value !== undefined && !positiveQuantity(quantity.value))
      ? 'uncertain'
      : quantity.certainty === 'missing'
        ? 'missing'
        : quantityIds.length > 1 && !wholeGroup
          ? 'shared'
          : 'exact';
  return {
    quantity: { kind: quantityKind, value: quantity.value, itemIds: [...quantityIds] },
    unit: fact(
      'unit',
      claims.map((claim) => claim.unit),
    ),
    action: fact(
      'action',
      claims.map((claim) => claim.action),
    ),
    notBefore: fact(
      'notBefore',
      claims.map((claim) => claim.notBefore),
    ),
    condition: fact(
      'condition',
      claims.map((claim) => claim.condition),
    ),
    owner: fact(
      'owner',
      claims.map((claim) => claim.owner),
    ),
  };
}

/** Identity includes content: an ID alone cannot make two different claims one counted group. */
function claimKey(readback: ItemReadback, claim: ParsedClaim): string {
  return JSON.stringify({
    utteranceId: readback.utteranceId,
    id: claim.id,
    itemIds: [...claim.itemIds].sort(),
    action: claim.action,
    quantity: claim.quantity,
    unit: claim.unit,
    notBefore: claim.notBefore,
    condition: claim.condition,
    owner: claim.owner,
    uncertainFields: [...claim.uncertainFields].sort(),
    evidence: claim.evidence,
    basis: claim.basis,
  });
}

/**
 * Projection only: no parsing, confirmations, or edits. Quantities come from approved items or
 * active claims, never from distributing a shared count across the expected quantities.
 */
export function buildComparisonView(
  state: HandoverState,
  comparisons: ItemComparison[],
): ComparisonView {
  const hasCheckedReply =
    state.utterances.some((utterance) => utterance.role === 'incoming') ||
    state.items.some((item) => !!state.readbacks[item.id]);
  const items = new Map(state.items.map((item) => [item.id, item]));
  const results = new Map(comparisons.map((result) => [result.itemId, result]));
  const statuses = new Map(
    state.items.map((item) => [
      item.id,
      itemStatus(item, state.readbacks[item.id], results.get(item.id), hasCheckedReply),
    ]),
  );

  // Summing the approved plan is safe only within identical units, actions, times, conditions and owners.
  const planGroups = new Map<string, HandoverItem[]>();
  for (const item of state.items) {
    const key = JSON.stringify([
      item.unit,
      item.action,
      item.notBefore,
      item.condition,
      item.owner,
    ]);
    const group = planGroups.get(key) ?? [];
    group.push(item);
    planGroups.set(key, group);
  }
  const approved = [...planGroups.values()].map((group): ComparisonLaneEntry => {
    const facts = approvedFacts(group);
    return {
      key: `plan:${group.map((item) => item.id).join(',')}`,
      itemIds: group.map((item) => item.id),
      labels: group.map((item) => item.label),
      status: 'plan',
      facts,
      attentionFields: [],
      glyphCount: glyphCount(facts, 'plan', []),
    };
  });

  const consumed = new Set<string>();
  const checked: ComparisonLaneEntry[] = [];
  if (hasCheckedReply)
    for (const item of state.items) {
      if (consumed.has(item.id)) continue;
      const readback = state.readbacks[item.id];
      const claim = readback?.claims.length === 1 ? readback.claims[0] : undefined;
      const candidateIds = claim?.itemIds ?? [];
      const candidateItems = candidateIds.map((id) => items.get(id));
      // Only one complete, current, unambiguous claim can supply one displayed group count.
      // A targeted repair, removed member or changed revision breaks this grouping immediately.
      const fullGroup =
        !!readback &&
        !!claim &&
        candidateIds.length > 1 &&
        new Set(candidateIds).size === candidateIds.length &&
        candidateIds.includes(item.id) &&
        positiveQuantity(claim.quantity) &&
        !!claim.unit?.trim() &&
        !!claim.action &&
        claim.uncertainFields.length === 0 &&
        readback.issues.length === 0 &&
        candidateItems.every((member) => !!member) &&
        new Set(candidateItems.map((member) => unitKey(member!.unit))).size === 1 &&
        candidateIds.every((id) => {
          const member = items.get(id)!;
          const active = state.readbacks[id];
          const result = results.get(id);
          return (
            !consumed.has(id) &&
            !!active &&
            active.itemRevision === member.revision &&
            result?.itemRevision === member.revision &&
            !result.stale &&
            active.issues.length === 0 &&
            !result.findings.some(
              (finding) =>
                finding.status === 'uncertainty' &&
                ['object', 'quantity', 'unit', 'action'].includes(finding.field),
            ) &&
            active.claims.length === 1 &&
            claimKey(active, active.claims[0]!) === claimKey(readback, claim)
          );
        });
      const group = fullGroup
        ? state.items.filter((member) => candidateIds.includes(member.id))
        : [item];
      group.forEach((member) => consumed.add(member.id));
      const groupResults = group
        .map((member) => results.get(member.id))
        .filter((result): result is ItemComparison => !!result);
      const status = combinedStatus(group.map((member) => statuses.get(member.id)!));
      const attentionFields = [
        ...new Set(
          groupResults.flatMap((result) => result.findings.map((finding) => finding.field)),
        ),
      ];
      const facts = checkedFacts(readback, groupResults, fullGroup);
      checked.push({
        key: `checked:${group.map((member) => member.id).join(',')}`,
        itemIds: group.map((member) => member.id),
        labels: group.map((member) => member.label),
        status,
        facts,
        attentionFields,
        glyphCount: glyphCount(facts, status, attentionFields),
        ...(status === 'stale'
          ? { readbackRevision: readback?.itemRevision, currentRevision: item.revision }
          : {}),
      });
    }

  const allStatuses = [...statuses.values()];
  const matchedItems = allStatuses.filter(
    (status) => status === 'matches' || status === 'confirmed',
  ).length;
  return {
    hasCheckedReply,
    approved,
    checked,
    summary: {
      status: combinedStatus(allStatuses),
      itemCount: state.items.length,
      matchedItems,
      confirmedItems: allStatuses.filter((status) => status === 'confirmed').length,
      unresolvedItems: state.items.length - matchedItems,
      staleItems: allStatuses.filter((status) => status === 'stale').length,
    },
  };
}
