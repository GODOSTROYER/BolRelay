import { expect, test as base, type Page, type TestInfo } from '@playwright/test';
import { DEMO_TRANSCRIPTS } from '../src/domain';
import type { PhoneSession } from '../src/phone/types';

interface PhoneFixture {
  /** Every phone request except the status check. A rehearsal must make none. */
  requests: string[];
  session: () => Promise<PhoneSession>;
}

// The server is never used for a rehearsal: only the status check is answered, and the
// session is read back from the tab storage that the browser itself wrote.
const test = base.extend<{ phone: PhoneFixture }>({
  phone: async ({ page }, use) => {
    const requests: string[] = [];
    await page.route('**/api/phone/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (!path.endsWith('/status')) {
        requests.push(route.request().method() + ' ' + path);
        await route.fulfill({ status: 500, json: { error: 'A rehearsal must not call this.' } });
        return;
      }
      await route.fulfill({
        json: {
          provider: 'vobiz',
          speechProvider: 'sarvam',
          liveConfigured: false,
          rehearsalAvailable: true,
          requiresToken: false,
          inboundNumber: null,
          parser: 'local-rules',
          missing: [],
          invalid: [],
        },
      });
    });
    await use({
      requests,
      session: async () =>
        JSON.parse(
          await page.evaluate(() => {
            const keys = Object.keys(sessionStorage).filter((key) =>
              key.startsWith('vakya.phone-rehearsal.v1:'),
            );
            if (keys.length !== 1) throw new Error('Expected one saved rehearsal.');
            return sessionStorage.getItem(keys[0])!;
          }),
        ) as PhoneSession,
    });
  },
});

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      errors.push(message.type() + ': ' + message.text());
  });
  return errors;
}

async function capture(page: Page, testInfo: TestInfo, name: string, fullPage = false) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({
    path: testInfo.outputPath(name),
    fullPage,
    animations: 'disabled',
  });
}

async function openPhone(page: Page) {
  await page.goto('/');
  await expect(page).toHaveTitle(/Vakya/);
  await expect(page.getByTestId('phone-panel')).toBeHidden();
  await page.getByTestId('phone-channel').click();
  await expect(page.getByTestId('phone-panel')).toBeVisible();
  await expect(page.getByTestId('phone-readiness')).toHaveText('Live calling: key not set');
  await expect(page.getByTestId('phone-mode')).toHaveText('Rehearsal · no phone call');
}

async function startRehearsal(page: Page) {
  await openPhone(page);
  await page.getByTestId('phone-approve').check();
  await page.getByTestId('phone-publish').click();
  await expect(page.getByTestId('phone-rehearsal-text')).toBeVisible();
}

async function reply(page: Page, text: string) {
  await page.getByTestId('phone-rehearsal-text').fill(text);
  await page.getByTestId('phone-send-rehearsal').click();
  await expect(page.getByTestId('phone-rehearsal-text')).toHaveValue('');
}

for (const viewport of [
  { name: 'desktop', width: 1536, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(
    'phone setup and waiting design evidence: ' + viewport.name,
    async ({ page, phone }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const errors = watchErrors(page);
      await openPhone(page);
      await expect(page.locator('.phone-instructions')).toHaveAttribute('open', '');
      await expect(page.getByTestId('phone-approve')).not.toBeChecked();
      await expect(page.getByTestId('phone-publish')).toBeDisabled();
      await expect(
        page.getByRole('button', { name: 'Use live calling', exact: true }),
      ).toBeDisabled();
      await capture(
        page,
        testInfo,
        'phone-initial-' + viewport.name + '.png',
        viewport.name === 'mobile',
      );

      await page.getByTestId('phone-approve').check();
      await page.getByTestId('phone-publish').focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('phone-next-reply-instruction')).toBeFocused();
      await expect(page.getByTestId('phone-session-status')).toContainText(
        'Waiting for an explanation',
      );
      await expect(page.getByTestId('phone-waiting-reply')).toBeVisible();
      await expect(page.getByTestId('phone-next-reply-instruction')).toContainText(
        'Type the complete plan',
      );
      await expect(page.getByTestId('phone-next-reply-instruction')).not.toContainText(
        /pause|hash|seconds/,
      );
      await expect(page.getByTestId('phone-latest-reply')).toHaveCount(0);
      await expect(page.getByTestId('phone-checks')).toContainText('Waiting for explanation');
      await expect(page.getByTestId('phone-checks')).not.toContainText('Details missing');
      await expect(page.getByTestId('phone-apply')).toBeDisabled();
      expect((await phone.session()).turns.filter((turn) => turn.role === 'worker')).toHaveLength(
        0,
      );
      await capture(page, testInfo, 'phone-waiting-' + viewport.name + '.png');
      await expect(page.getByTestId('phone-mode')).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('phone-current-prompt')).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('phone-send-rehearsal')).toBeInViewport({ ratio: 1 });

      // Native disclosures expose the complete original prompt and the published
      // plan without replacing either with fabricated or abbreviated source text.
      await page.locator('.phone-full-prompt > summary').click();
      await expect(page.getByTestId('phone-current-prompt')).toContainText(
        'Nagpur parcels: 8 parcels.',
      );
      await expect(page.locator('.phone-full-prompt p')).toHaveText(
        (await phone.session()).currentPrompt,
      );
      await page.locator('.phone-full-prompt > summary').click();
      const plan = page.getByTestId('phone-checks');
      if (viewport.name === 'mobile') {
        await expect(plan).not.toHaveAttribute('open', '');
        await plan.locator(':scope > summary').click();
      }
      await expect(plan).toHaveAttribute('open', '');
      await expect(
        plan.getByText('Until address confirmed', { exact: true }).first(),
      ).toBeVisible();
      if (viewport.name === 'mobile') await plan.locator(':scope > summary').click();

      // A mismatch needs a specific clarification and typed guidance; the exact
      // telephone-agent prompt stays intact in its explicitly labeled disclosure.
      await reply(page, DEMO_TRANSCRIPTS['en-IN'].mistaken);
      await expect(page.getByTestId('phone-session-status')).toContainText('Clarification needed');
      await expect(page.getByTestId('phone-next-reply-instruction')).toBeFocused();
      await expect(page.getByTestId('phone-next-reply-instruction')).toContainText('Joshi');
      await expect(page.getByTestId('phone-next-reply-instruction')).toContainText(
        'Type the complete plan',
      );
      await expect(page.getByTestId('phone-next-reply-instruction')).not.toContainText(
        /pause|hash|seconds/,
      );
      await capture(page, testInfo, 'phone-clarification-' + viewport.name + '.png');
      await page.locator('.phone-full-prompt > summary').click();
      await expect(page.locator('.phone-full-prompt p')).toHaveText(
        (await phone.session()).currentPrompt,
      );
      await page.locator('.phone-full-prompt > summary').click();
      expect(phone.requests).toEqual([]);
      expect(errors).toEqual([]);
    },
  );
}

for (const language of [
  { code: 'hi-IN', label: 'हिन्दी', typed: 'लिखें', spoken: /सेकंड|हैश/ },
  { code: 'mr-IN', label: 'मराठी', typed: 'लिहा', spoken: /सेकंद|हॅश/ },
] as const) {
  test(
    'typed phone clarification uses the selected language: ' + language.code,
    async ({ page, phone }, testInfo) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const errors = watchErrors(page);
      await page.goto('/');
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.getByRole('option', { name: language.label, exact: true }).click();
      await page.getByTestId('phone-channel').click();
      await page.getByTestId('phone-approve').check();
      await page.getByTestId('phone-publish').click();
      await expect(page.getByTestId('phone-rehearsal-text')).toBeVisible();
      expect((await phone.session()).language).toBe(language.code);
      await reply(page, DEMO_TRANSCRIPTS[language.code].mistaken);
      await expect(page.getByTestId('phone-session-status')).toContainText('Clarification needed');
      const prompt = page.getByTestId('phone-next-reply-instruction');
      await expect(prompt).toContainText(language.typed);
      await expect(prompt).not.toContainText(language.spoken);
      await expect(prompt).toBeFocused();
      await capture(page, testInfo, 'phone-clarification-' + language.code + '-mobile.png');
      await page.locator('.phone-full-prompt > summary').click();
      await expect(page.locator('.phone-full-prompt p')).toHaveText(
        (await phone.session()).currentPrompt,
      );
      await page.locator('.phone-full-prompt > summary').click();
      await reply(page, DEMO_TRANSCRIPTS[language.code].corrected);
      await expect(page.getByTestId('phone-session-status')).toContainText('confirmation needed');
      await expect(prompt).toContainText(language.typed);
      expect(phone.requests).toEqual([]);
      expect(errors).toEqual([]);
    },
  );
}

test('phone matched desktop keeps confirmation and explicit board application separate', async ({
  page,
  phone,
}, testInfo) => {
  await page.setViewportSize({ width: 1536, height: 1024 });
  const errors = watchErrors(page);
  await startRehearsal(page);
  const boardBefore = await page.evaluate(() => localStorage.getItem('vakya.workspace.v1'));
  await reply(page, DEMO_TRANSCRIPTS['en-IN'].corrected);
  await expect(page.getByTestId('phone-next-reply-instruction')).toBeFocused();
  await expect(page.getByTestId('phone-session-status')).toContainText('confirmation needed');
  await expect(page.getByTestId('phone-next-reply-instruction')).toContainText(
    'Type “confirm handover”',
  );
  await expect(page.getByTestId('phone-latest-reply')).toContainText(
    DEMO_TRANSCRIPTS['en-IN'].corrected,
  );
  await expect(page.getByTestId('phone-apply')).toBeEnabled();
  await expect(page.getByTestId('phone-apply')).not.toHaveClass(/button-primary/);
  await expect(page.getByTestId('phone-send-rehearsal')).toHaveClass(/button-primary/);
  await expect(page.locator('.phone-apply-note')).toHaveText('Confirmation stays pending.');
  const actionWidth = await page
    .locator('.phone-result-actions')
    .evaluate((element) => element.clientWidth);
  for (const id of ['phone-apply', 'phone-new-session']) {
    const target = await page.getByTestId(id).boundingBox();
    expect(target).not.toBeNull();
    expect(target!.width).toBeLessThan(actionWidth * 0.75);
    expect(target!.height).toBeGreaterThanOrEqual(44);
  }
  await capture(page, testInfo, 'phone-matched-desktop.png');
  expect(await page.evaluate(() => localStorage.getItem('vakya.workspace.v1'))).toBe(boardBefore);

  // The quieter action still applies an unconfirmed check explicitly. It must
  // never grant confirmation or require acknowledgment before it can be used.
  await page.getByTestId('phone-apply').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('phone-apply')).toHaveText('Applied to board');
  await expect(page.locator('.phone-apply-note')).toHaveText('Confirmation stays pending.');
  await page.getByTestId('board-channel').click();
  for (const id of ['NAGPUR', 'J1', 'J2'])
    await expect(page.getByTestId('item-' + id)).toHaveAttribute('data-confirmed', 'false');
  const unconfirmedBoard = await page.evaluate(() => localStorage.getItem('vakya.workspace.v1'));
  expect(unconfirmedBoard).not.toBe(boardBefore);
  await page.getByTestId('phone-channel').click();

  await reply(page, 'confirm handover');
  await expect(page.getByTestId('phone-session-status')).toContainText(
    'Explanation matched and confirmed',
  );
  await expect(page.getByTestId('phone-apply')).toHaveClass(/button-primary/);
  await expect(page.getByTestId('phone-apply')).toBeEnabled();
  await expect(page.getByTestId('phone-send-rehearsal')).not.toHaveClass(/button-primary/);
  expect(await page.evaluate(() => localStorage.getItem('vakya.workspace.v1'))).toBe(
    unconfirmedBoard,
  );
  await page.getByTestId('phone-apply').click();
  await expect(page.getByTestId('phone-apply')).toHaveText('Applied to board');
  await expect(page.getByTestId('phone-progress')).toContainText('Applied');
  await page.getByTestId('board-channel').click();
  for (const id of ['NAGPUR', 'J1', 'J2'])
    await expect(page.getByTestId('item-' + id)).toHaveAttribute('data-confirmed', 'true');
  await page.getByTestId('phone-channel').click();
  await page.getByTestId('phone-new-session').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('phone-review-heading')).toBeFocused();
  await expect(page.getByTestId('phone-approve')).not.toBeChecked();
  expect(phone.requests).toEqual([]);
  expect(errors).toEqual([]);
});

test('phone mobile error keeps the reply and the last check, then a new session continues', async ({
  page,
  phone,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = watchErrors(page);
  await startRehearsal(page);
  // Fill the conversation to its turn limit, then let a reload restore it.
  const full = await phone.session();
  while (full.turns.length < 118)
    full.turns.push({ ...full.turns[0], id: 'agent-filler-' + full.turns.length });
  await page.evaluate((payload) => {
    const key = Object.keys(sessionStorage).find((entry) =>
      entry.startsWith('vakya.phone-rehearsal.v1:'),
    )!;
    sessionStorage.setItem(key, payload);
  }, JSON.stringify(full));
  await page.reload();
  await page.getByTestId('phone-channel').click();
  const text = DEMO_TRANSCRIPTS['en-IN'].corrected;
  await page.getByTestId('phone-rehearsal-text').fill(text);
  await page.getByTestId('phone-send-rehearsal').click();
  await expect(page.getByTestId('phone-request-error')).toContainText('turn limit');
  await expect(page.getByTestId('phone-rehearsal-text')).toHaveValue(text);
  await expect(page.getByTestId('phone-apply')).toBeDisabled();
  expect((await phone.session()).turns.filter((turn) => turn.role === 'worker')).toHaveLength(0);
  await capture(page, testInfo, 'phone-error-mobile.png');

  await page.getByTestId('phone-new-session').click();
  await expect(page.getByTestId('phone-request-error')).toHaveCount(0);
  await page.getByTestId('phone-approve').check();
  await page.getByTestId('phone-publish').click();
  await reply(page, text);
  await expect(page.getByTestId('phone-latest-reply')).toContainText(text);
  await expect(page.getByTestId('phone-session-status')).toContainText('confirmation needed');
  expect((await phone.session()).turns.filter((turn) => turn.role === 'worker')).toHaveLength(1);
  expect(phone.requests).toEqual([]);
  await capture(page, testInfo, 'phone-retry-mobile.png');
  expect(errors).toEqual([]);
});
