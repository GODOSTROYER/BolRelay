import { expect, test, type Page } from '@playwright/test';
import { DEMO_TRANSCRIPTS } from '../src/domain/fixtures';

const itemIds = ['NAGPUR', 'J1', 'J2'] as const;

async function watchPhoneMutations(page: Page) {
  const requests: string[] = [];
  await page.route('**/api/phone/**', async (route) => {
    const request = route.request();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      await route.continue();
      return;
    }
    requests.push(`${request.method()} ${new URL(request.url()).pathname}`);
    // A board-only test must never create a phone session or accidentally dial,
    // even if a developer happens to have live credentials in the environment.
    await route.fulfill({
      status: 503,
      json: { error: 'Unexpected phone mutation during the board experience test.' },
    });
  });
  return requests;
}

async function expectUnconfirmedItems(page: Page) {
  for (const id of itemIds)
    await expect(page.getByTestId(`item-${id}`)).toHaveAttribute('data-confirmed', 'false');
}

async function expectOriginalMismatch(page: Page) {
  await expect(page.getByTestId('item-NAGPUR')).toHaveAttribute('data-status', 'agreement');
  for (const id of ['J1', 'J2'])
    await expect(page.getByTestId(`item-${id}`)).toHaveAttribute('data-status', 'contradiction');
  await expectUnconfirmedItems(page);
}

async function expectDiagramLane(
  page: Page,
  laneId: 'approved-plan' | 'checked-plan',
  expected: { action: 'dispatch' | 'hold'; quantity: number }[],
) {
  const lane = page.getByTestId(laneId);
  const entryId = laneId === 'approved-plan' ? 'plan-entry' : 'checked-entry';
  await expect(lane.getByTestId(entryId)).toHaveCount(expected.length);
  for (const { action, quantity } of expected) {
    const entry = lane.locator(
      `[data-testid="${entryId}"][data-action="${action}"][data-quantity="${quantity}"][data-unit="parcel"]`,
    );
    await expect(entry).toBeVisible();
    // Check the rendered meaning as well as its structured quantity. A hidden
    // data attribute alone does not explain the plan to the person using it.
    const displayedQuantity = entry.locator('.comparison-visual-number');
    await expect(displayedQuantity).toBeVisible();
    await expect(displayedQuantity).toHaveText(String(quantity));
    await expect(entry).toContainText(/parcels?/i);
    await expect(entry).toContainText(new RegExp(action, 'i'));
  }
}

async function expectApprovedPlan(page: Page) {
  await expectDiagramLane(page, 'approved-plan', [
    { action: 'dispatch', quantity: 8 },
    { action: 'hold', quantity: 2 },
  ]);
}

test('the first viewport shows the actual plan comparison and a next action on mobile and desktop', async ({
  page,
}, testInfo) => {
  const phoneMutations = await watchPhoneMutations(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page).toHaveTitle(/BolRelay/i);
    await page.evaluate(() => document.fonts.ready);
    const guide = page.getByTestId('demo-guide');
    const diagram = page.getByTestId('plan-comparison-visual');
    const correction = page.getByTestId('demo-correct-reply');

    await expect(page.getByTestId('board-channel')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('phone-channel')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#board-workspace')).toBeVisible();
    await expect(page.locator('#phone-workspace')).toHaveCount(1);
    await expect(page.locator('#phone-workspace')).toBeHidden();
    await expect(guide).toContainText(/example.*no call/i);
    await expectApprovedPlan(page);
    await expectDiagramLane(page, 'checked-plan', [{ action: 'dispatch', quantity: 10 }]);
    await expect(correction).toHaveAccessibleName('Fill corrected example');
    await expect(correction).toBeEnabled();

    // Visibility alone permits content far below the fold. Neither assertion
    // scrolls, so this checks the actual first screen the visitor receives.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(diagram).toBeInViewport({ ratio: 1 });
    await expect(correction).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('incoming-transcript')).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('check-readback')).toBeInViewport({ ratio: 1 });
    expect(
      await correction.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return hit === element || (hit !== null && element.contains(hit));
      }),
    ).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: testInfo.outputPath(`first-screen-${viewport.width}x${viewport.height}.png`),
    });

    // The compact visual is backed by the original words, reachable through a
    // deliberate disclosure rather than a rewritten substitute for the source.
    const originals = page.getByTestId('comparison-evidence');
    await expect(originals).not.toHaveAttribute('open', '');
    await originals.locator(':scope > summary').click();
    await expect(originals).toHaveAttribute('open', '');
    const quotes = originals.locator('details.discrepancy').first().locator('.evidence-quote p');
    await expect(quotes.nth(0)).toBeVisible();
    const source = (await quotes.nth(0).innerText()).trim();
    expect(source.length).toBeGreaterThan(0);
    expect(DEMO_TRANSCRIPTS['en-IN'].outgoing).toContain(source);
    expect(source).toContain('Joshi');
    await expect(quotes.nth(1)).toBeVisible();
    await expect(quotes.nth(1)).toHaveText(DEMO_TRANSCRIPTS['en-IN'].mistaken.replace(/\.$/, ''));
  }

  expect(phoneMutations).toEqual([]);
  expect(errors).toEqual([]);
});

test('the correction action only fills a real draft, which survives channel switching and requires check then confirmation', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const phoneMutations = await watchPhoneMutations(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expectOriginalMismatch(page);
  await expectDiagramLane(page, 'checked-plan', [{ action: 'dispatch', quantity: 10 }]);
  await expect(page.getByTestId('confirm-handover')).toBeDisabled();

  await page.getByTestId('demo-correct-reply').click();
  const composer = page.getByTestId('incoming-transcript');
  await expect(composer).toHaveValue(DEMO_TRANSCRIPTS['en-IN'].corrected);
  await expect(composer).toBeFocused();
  await expect(page.getByTestId('check-readback')).toBeEnabled();
  await expect(page.getByTestId('draft-status')).toHaveText('Draft not checked');
  await expectDiagramLane(page, 'checked-plan', [{ action: 'dispatch', quantity: 10 }]);
  await expectOriginalMismatch(page);
  await expect(page.getByTestId('confirm-handover')).toBeDisabled();

  // Changing channels must neither submit the draft nor leave an invisible
  // composer active. Returning to the board must preserve the recipient's text.
  await page.getByTestId('phone-channel').click();
  await expect(page.getByTestId('phone-channel')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#phone-workspace')).toBeVisible();
  await expect(page.locator('#board-workspace')).toBeHidden();
  await expect(composer).toBeHidden();
  expect(
    await page.evaluate(() => document.activeElement?.closest('#board-workspace') != null),
  ).toBe(false);
  await page.getByTestId('board-channel').click();
  await expect(page.getByTestId('board-channel')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#phone-workspace')).toHaveCount(1);
  await expect(page.locator('#phone-workspace')).toBeHidden();
  await expect(composer).toBeVisible();
  await expect(composer).toHaveValue(DEMO_TRANSCRIPTS['en-IN'].corrected);
  await expect(page.getByTestId('draft-status')).toHaveText('Draft not checked');
  await expectDiagramLane(page, 'checked-plan', [{ action: 'dispatch', quantity: 10 }]);
  await expectOriginalMismatch(page);

  await page.getByTestId('check-readback').click();
  for (const id of itemIds)
    await expect(page.getByTestId(`item-${id}`)).toHaveAttribute('data-status', 'agreement');
  await expectDiagramLane(page, 'checked-plan', [
    { action: 'dispatch', quantity: 8 },
    { action: 'hold', quantity: 2 },
  ]);
  await expect(page.getByTestId('draft-status')).toBeHidden();
  await expectUnconfirmedItems(page);
  await expect(page.getByTestId('confirm-handover')).toBeEnabled();
  await page.getByTestId('confirm-handover').click();
  await expect(page.locator('#handover-completion')).toBeFocused();
  await expect(page.getByTestId('confirm-handover')).toHaveCount(0);
  for (const id of itemIds)
    await expect(page.getByTestId(`item-${id}`)).toHaveAttribute('data-confirmed', 'true');
  for (const id of ['J1', 'J2'])
    await expect(page.getByTestId(`item-${id}`)).toHaveAttribute('data-action', 'hold');

  await page.reload();
  await expect(page.getByTestId('board-channel')).toHaveAttribute('aria-pressed', 'true');
  for (const id of itemIds) {
    await expect(page.getByTestId(`item-${id}`)).toHaveAttribute('data-status', 'agreement');
    await expect(page.getByTestId(`item-${id}`)).toHaveAttribute('data-confirmed', 'true');
  }
  expect(phoneMutations).toEqual([]);
  expect(errors).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('mobile-confirmed-example.png') });
});
