import { expect, test, type Locator, type Page } from '@playwright/test';

async function expectFocusContrast(control: Locator) {
  await control.focus();
  const focus = await control.evaluate((element) => {
    const style = getComputedStyle(element);
    const backgrounds: string[] = [];
    for (let node = element.parentElement; node; node = node.parentElement)
      backgrounds.unshift(getComputedStyle(node).backgroundColor);
    return {
      width: style.outlineWidth,
      style: style.outlineStyle,
      color: style.outlineColor,
      backgrounds,
    };
  });
  const rgb = (value: string) => value.match(/[\d.]+/g)!.map(Number);
  const background = focus.backgrounds.reduce(
    (back, value) => {
      const front = rgb(value),
        alpha = front[3] ?? 1;
      return back.map((part, index) => front[index]! * alpha + part * (1 - alpha));
    },
    [255, 255, 255],
  );
  const luminance = (color: number[]) =>
    color.slice(0, 3).reduce((sum, part, index) => {
      const value = part / 255;
      return (
        sum +
        (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4) *
          [0.2126, 0.7152, 0.0722][index]!
      );
    }, 0);
  const a = luminance(rgb(focus.color)),
    b = luminance(background);
  expect(focus.style).toBe('solid');
  expect(parseFloat(focus.width)).toBeGreaterThanOrEqual(2);
  expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(3);
}

async function measureTextContrast(page: Page, selectors: string[]) {
  return page.evaluate((selectors) => {
    type Color = [number, number, number, number];
    const color = (value: string): Color => {
      const parts = value.match(/[\d.]+/g)!.map(Number);
      return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1];
    };
    const over = (front: Color, back: Color): Color => [
      front[0] * front[3] + back[0] * (1 - front[3]),
      front[1] * front[3] + back[1] * (1 - front[3]),
      front[2] * front[3] + back[2] * (1 - front[3]),
      1,
    ];
    const luminance = (c: Color) =>
      c
        .slice(0, 3)
        .map((part) => {
          const value = part / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        })
        .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index]!, 0);
    return selectors.flatMap((selector) =>
      [...document.querySelectorAll(selector)].map((element) => {
        const ancestors: Element[] = [];
        for (let node: Element | null = element; node; node = node.parentElement)
          ancestors.unshift(node);
        const background = ancestors.reduce<Color>(
          (back, node) => over(color(getComputedStyle(node).backgroundColor), back),
          [255, 255, 255, 1],
        );
        const foreground = over(color(getComputedStyle(element).color), background);
        const a = luminance(foreground),
          b = luminance(background);
        return {
          selector,
          text: element.textContent?.trim(),
          contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        };
      }),
    );
  }, selectors);
}

async function start(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page).toHaveTitle(/BolRelay/);
  await expect(page.getByTestId('plan-comparison-visual')).toBeVisible();
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  return errors;
}

test('the rendered type and enabled supporting text remain legible on their actual surfaces', async ({
  page,
}, testInfo) => {
  await page.route('**/api/status', (route) =>
    route.fulfill({
      json: {
        ok: true,
        modelConfigured: true,
        modelName: 'Synthetic test adapter',
        requiresToken: false,
      },
    }),
  );
  const errors = await start(page);
  const fonts = await page.evaluate(() =>
    [...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family),
  );
  expect(fonts.some((font) => /Manrope Variable/.test(font))).toBe(true);
  await page.locator('.capture-help > summary').click();
  const selectors = [
    '.role-tabs [aria-selected="true"]',
    '.role-tabs [aria-selected="false"]',
    '.item-revision',
    '.confirmation-disclosure',
    '.workspace-note p',
    '.page-footer > button',
    '.page-footer > span:nth-child(2)',
    '.workspace-note button',
    '.capture-note',
    '.comparison-visual-identity',
    '.comparison-visual-chip.is-unresolved',
  ];
  const measurements = await measureTextContrast(page, selectors);
  for (const measurement of measurements)
    expect(measurement.contrast, measurement.selector).toBeGreaterThanOrEqual(4.5);
  await testInfo.attach('Computed rendered text contrast', {
    body: JSON.stringify(measurements, null, 2),
    contentType: 'application/json',
  });

  await page.keyboard.press('Tab');
  await expectFocusContrast(page.getByRole('tab', { name: /^Reply/ }));
  await expectFocusContrast(page.getByTestId('incoming-transcript'));
  await expectFocusContrast(page.locator('.comparison-evidence > summary'));
  await page.getByTestId('edit-NAGPUR').click();
  await expectFocusContrast(page.getByRole('dialog').getByLabel('Item name', { exact: true }));
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Settings & privacy', exact: true }).click();
  const settingsMeasurements = [];
  for (const name of [/Local rule checks/, /Model-assisted extraction/]) {
    await page.getByRole('radio', { name }).check();
    const pairs = await measureTextContrast(page, [
      '.settings-section > p',
      '.mode-option:not(.unavailable) small',
    ]);
    expect(pairs.length).toBeGreaterThanOrEqual(5);
    for (const pair of pairs) expect(pair.contrast, pair.text).toBeGreaterThanOrEqual(4.5);
    settingsMeasurements.push({ selected: name.source, pairs });
  }
  await testInfo.attach('Settings rendered text contrast', {
    body: JSON.stringify(settingsMeasurements, null, 2),
    contentType: 'application/json',
  });
  await page.screenshot({
    path: testInfo.outputPath('settings-readable-descriptions.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('instruction editing shows the actual quantity and time changes in Activity', async ({
  page,
}, testInfo) => {
  const errors = await start(page);
  await page.getByTestId('edit-NAGPUR').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Quantity', { exact: true }).fill('9');
  await dialog.getByLabel('Not before', { exact: true }).fill('16:00');
  await page.screenshot({
    path: testInfo.outputPath('edit-instruction-desktop.png'),
    animations: 'disabled',
  });
  await page.getByTestId('save-item').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('item-NAGPUR')).toHaveAttribute('data-revision', '2');
  await expect(page.getByTestId('item-NAGPUR')).toHaveAttribute('data-confirmed', 'false');
  await expect(page.getByTestId('scope-question')).toBeVisible();
  await expect(page.getByTestId('scope-question')).toContainText('this item');
  await expect(page.getByTestId('scope-question')).not.toContainText('each item');
  await page.getByRole('button', { name: 'Activity', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Handover activity', exact: true })).toBeFocused();
  await expect(page.locator('#handover-heading')).toBeInViewport({ ratio: 1 });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  const diff = page.locator('.event-diff').first();
  await expect(diff).toContainText('r1 → r2');
  await expect(diff.locator('.event-change').filter({ hasText: 'Quantity' })).toContainText('8');
  await expect(diff.locator('.event-change').filter({ hasText: 'Quantity' })).toContainText('9');
  await expect(diff.locator('.event-change').filter({ hasText: 'Earliest time' })).toContainText(
    '15:00',
  );
  await expect(diff.locator('.event-change').filter({ hasText: 'Earliest time' })).toContainText(
    '16:00',
  );
  await expect(diff.locator('.event-change').filter({ hasText: 'Action' })).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath('activity-actual-changes-desktop.png'),
    animations: 'disabled',
  });
  const source = page.locator('.transcript-archive details').filter({ hasText: 'Outgoing' }).last();
  await source.locator('summary').click();
  await expect(source).toContainText('eight Nagpur parcels');
  await page.getByRole('button', { name: 'Back to handover', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#handover-heading')).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  expect(errors).toEqual([]);
});

test('release preview preserves cancel and the result never covers the focused reply', async ({
  page,
}, testInfo) => {
  const errors = await start(page);
  await expect(page.getByTestId('clarify-J1')).toHaveAccessibleName('Fix reply: Joshi · J1');
  await expect(page.getByTestId('release-J1')).toHaveAccessibleName('Change plan: dispatch J1');
  await page.getByTestId('release-J1').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.release-before')).toContainText('Hold');
  await expect(dialog.locator('.release-after')).toContainText('Hold condition removed');
  await expect(dialog).toContainText('Fresh explanation required');
  await page.screenshot({
    path: testInfo.outputPath('release-transition-desktop.png'),
    animations: 'disabled',
  });
  await dialog.getByRole('button', { name: 'Keep on hold', exact: true }).click();
  await expect(page.getByTestId('item-J1')).toHaveAttribute('data-action', 'hold');
  await expect(page.getByTestId('item-J1')).toHaveAttribute('data-revision', '1');
  await page.getByTestId('release-J1').click();
  await page.getByTestId('confirm-release').click();
  await expect(page.getByTestId('item-J1')).toHaveAttribute('data-action', 'dispatch');
  await expect(page.getByTestId('item-J2')).toHaveAttribute('data-action', 'hold');
  const field = page.getByTestId('incoming-transcript');
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute(
    'placeholder',
    'In your own words, what will you do with this item?',
  );
  await expect(page.getByTestId('scope-question')).toBeVisible();
  await expect(page.getByTestId('scope-question')).toContainText('this item');
  await expect(page.getByTestId('scope-question')).not.toContainText('each item');
  const overlaps = await field.evaluate((element) => {
    const field = element.getBoundingClientRect();
    const notice = document.querySelector('.toast')!.getBoundingClientRect();
    return (
      field.left < notice.right &&
      field.right > notice.left &&
      field.top < notice.bottom &&
      field.bottom > notice.top
    );
  });
  expect(overlaps).toBe(false);
  await page.screenshot({
    path: testInfo.outputPath('release-focused-reply-desktop.png'),
    fullPage: true,
    animations: 'disabled',
  });
  expect(errors).toEqual([]);
});

test('small-screen comparison keeps named items and reflows without clipped controls', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const errors = await start(page);
  await expect(page.getByTestId('approved-plan')).toContainText('Nagpur parcels');
  await expect(page.getByTestId('approved-plan')).toContainText('Joshi · J1 + J2');
  await expect(page.getByTestId('plan-comparison-visual')).toHaveCSS(
    'grid-template-columns',
    /^(?!.*\s).*px$/,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({
    path: testInfo.outputPath('named-comparison-320x740.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByTestId('clarify-J1').click();
  await expect(page.getByTestId('scope-question')).toBeVisible();
  await expect(page.getByTestId('incoming-transcript')).toBeFocused();
  expect(errors).toEqual([]);
});
