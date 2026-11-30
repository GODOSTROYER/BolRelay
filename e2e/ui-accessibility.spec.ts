import { expect, test, type Page } from '@playwright/test';

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

async function openWorkspace(page: Page) {
  await page.goto('/');
  await expect(page).toHaveTitle(/BolRelay/i);
  await expect(page.getByTestId('incoming-transcript')).toBeVisible();
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
}

test('participant tabs keep keyboard focus, identify their panels and preserve each draft', async ({
  page,
}, testInfo) => {
  const errors = watchErrors(page);
  await openWorkspace(page);
  const instructions = page.getByRole('tab', { name: 'Outgoing instructions', exact: true });
  const reply = page.getByRole('tab', { name: /^Reply/ });
  const originalReply = await page.getByTestId('incoming-transcript').inputValue();

  await expect(reply).toHaveAttribute('aria-selected', 'true');
  await expect(reply).toHaveAttribute('tabindex', '0');
  await expect(instructions).toHaveAttribute('tabindex', '-1');
  await reply.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(instructions).toBeFocused();
  await expect(instructions).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveAttribute('id', 'composer-panel-outgoing');
  await expect(page.getByRole('tabpanel')).toHaveAccessibleName('Outgoing instructions');
  await expect(page.getByTestId('outgoing-transcript')).toBeVisible();
  await page
    .getByTestId('outgoing-transcript')
    .fill('Keep this outgoing draft while I review the reply.');

  await instructions.focus();
  await page.keyboard.press('End');
  await expect(reply).toBeFocused();
  await expect(page.getByRole('tabpanel')).toHaveAttribute('id', 'composer-panel-incoming');
  await expect(page.getByTestId('incoming-transcript')).toHaveValue(originalReply);
  await expect(reply).toHaveAccessibleName(/Reply/);
  await page.keyboard.press('Tab');
  await expect(page.locator('.language-control > button')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(reply).toBeFocused();

  // Right wraps to Instructions; Home also stays on the first tab.
  await page.keyboard.press('ArrowRight');
  await expect(instructions).toBeFocused();
  await expect(page.getByTestId('outgoing-transcript')).toHaveValue(
    'Keep this outgoing draft while I review the reply.',
  );
  await page.keyboard.press('Home');
  await expect(instructions).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(reply).toBeFocused();

  await page.evaluate(() => document.fonts.ready);
  const path = testInfo.outputPath('participant-keyboard-focus.png');
  await page.screenshot({ path, animations: 'disabled' });
  await testInfo.attach('Participant tab keyboard focus', { path, contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('translated regions expose their language and controls keep their visible names', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openWorkspace(page);
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.getByRole('option', { name: 'मराठी', exact: true }).click();
  await expect(page.locator('.composer')).toHaveAttribute('lang', 'mr-IN');
  await expect(page.getByTestId('incoming-transcript')).toHaveAttribute('lang', 'mr-IN');
  await expect(page.getByTestId('record-voice')).toHaveText('बोला');
  await expect(page.getByTestId('record-voice')).toHaveAccessibleName('बोला');
  const participantTabs = page.getByRole('tablist', { name: 'Participant', exact: true });
  await expect(participantTabs).toHaveAttribute('lang', 'en');
  for (const tab of await participantTabs.getByRole('tab').all()) {
    await expect(tab).toHaveAttribute('lang', 'mr-IN');
    await expect(tab).toHaveAccessibleName((await tab.innerText()).trim());
  }

  // The guide is a separate translated region, not part of the text input.
  await page.getByTestId('guided-view').click();
  await expect(page.getByTestId('recipient-guide')).toHaveAttribute('lang', 'mr-IN');
  await expect(page.getByTestId('recipient-guide')).toContainText('स्पष्ट');
  await expect(page.locator('.composer')).toHaveAttribute('lang', 'mr-IN');
  await page.getByTestId('new-handover').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'मराठी', exact: true }).click();
  await expect(dialog).toHaveAttribute('lang', 'mr-IN');
  await expect(dialog.locator('#dialog-title')).toContainText('नवीन');
  await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true })).toHaveAttribute(
    'lang',
    'en',
  );
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('dialog traversal skips closed details and recovers after the focused control is removed', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openWorkspace(page);
  const trigger = page.getByTestId('new-handover');
  await trigger.click();
  await page.getByTestId('new-spoken-instructions').fill('Send three Pune parcels after 4 PM.');
  await page.getByTestId('review-new-instructions').click();
  const dialog = page.getByRole('dialog');
  await expect(page.getByTestId('spoken-draft-preview')).toContainText('Pune');
  const summary = dialog.locator('.draft-metadata > summary');
  const editWords = dialog.getByRole('button', { name: 'Edit the words', exact: true });
  const close = dialog.getByRole('button', { name: 'Close dialog', exact: true });
  await expect(page.getByTestId('create-spoken-handover')).toBeDisabled();

  await summary.focus();
  await page.keyboard.press('Tab');
  await expect(editWords).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(summary).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(dialog.getByLabel('Handover name', { exact: true })).toBeFocused();
  await summary.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(editWords).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(editWords).toBeFocused();

  // Editing the words removes the review button that held focus. Tab returns
  // to a visible dialog control rather than continuing into the page behind it.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('new-spoken-instructions')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(errors).toEqual([]);
});
