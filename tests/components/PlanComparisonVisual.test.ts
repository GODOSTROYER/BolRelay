import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PlanComparisonVisual } from '../../src/components/PlanComparisonVisual';
import { compareHandover, createHandover, recordReadback } from '../../src/domain';

it('renders an explicit no-prerequisite mismatch as an unresolved detail instead of hiding it', () => {
  const initial = createHandover({
    items: [
      {
        id: 'JOSHI',
        label: 'Joshi',
        aliases: ['Joshi'],
        quantity: 2,
        unit: 'parcel',
        action: 'hold',
        notBefore: null,
        condition: 'address confirmed',
        owner: null,
      },
    ],
  });
  const text = 'I will hold two Joshi parcels without a prerequisite.';
  const utteranceId = 'explicit-none-reply';
  const state = recordReadback(initial, {
    utteranceId,
    text,
    role: 'incoming',
    language: 'en-IN',
    parser: 'model',
    itemRevisions: { JOSHI: 1 },
    claims: [
      {
        id: 'explicit-none-claim',
        itemIds: ['JOSHI'],
        action: 'hold',
        quantity: 2,
        unit: 'parcel',
        condition: null,
        uncertainFields: [],
        evidence: { utteranceId, text, start: 0, end: text.length },
      },
    ],
    issues: [],
    limitations: [],
  });
  const comparisons = compareHandover(state);
  expect(comparisons[0]?.findings).toEqual([
    expect.objectContaining({ field: 'condition', status: 'omission' }),
  ]);

  const html = renderToStaticMarkup(
    createElement(PlanComparisonVisual, { state, comparisons, language: 'en-IN' }),
  );
  const unresolvedDetails = html.match(
    /<span class="comparison-visual-chip is-unresolved">[\s\S]*?<\/span><\/span>/g,
  );
  expect(unresolvedDetails).toContainEqual(
    expect.stringContaining('<span>prerequisite · None</span>'),
  );
});
