import { expect, test, type Page } from '@playwright/test';
import { compareHandover, createDemoHandover, DEMO_TRANSCRIPTS } from '../src/domain';
import { instructionKey, type PhoneSession } from '../src/phone/types';

const correct = DEMO_TRANSCRIPTS['en-IN'].corrected;

async function startRehearsal(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('phone-panel')).toBeHidden();
  await page.getByTestId('phone-channel').click();
  await expect(page.getByTestId('phone-panel')).toBeVisible();
  await expect(page.getByTestId('phone-mode')).toHaveText('Rehearsal · no phone call');
  await expect(page.locator('.phone-instructions')).toHaveAttribute('open', '');
  await expect(page.getByTestId('phone-publish')).toBeDisabled();
  await page.getByTestId('phone-approve').check();
  await page.getByTestId('phone-publish').click();
  await expect(page.getByTestId('phone-rehearsal-text')).toBeVisible();
}

async function reply(page: Page, text: string) {
  await page.getByTestId('phone-rehearsal-text').fill(text);
  await page.getByTestId('phone-send-rehearsal').click();
  await expect(page.getByTestId('phone-rehearsal-text')).toHaveValue('');
}

/** Every phone request except the status check. A rehearsal must make none. */
function watchPhoneRequests(page: Page) {
  const requests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/phone/') && path !== '/api/phone/status')
      requests.push(request.method() + ' ' + path);
  });
  return requests;
}

test('keyless rehearsal repairs a mismatch and applies a confirmed result without placing calls', async ({
  page,
}) => {
  const phoneRequests = watchPhoneRequests(page);
  await startRehearsal(page);
  await reply(page, 'I will send all ten parcels after 3 PM.');
  await expect(page.getByTestId('phone-latest-reply')).toContainText('Typed rehearsal · no audio');
  await expect(page.getByTestId('phone-latest-reply')).toContainText(
    'I will send all ten parcels after 3 PM.',
  );
  await expect(page.getByTestId('phone-session-status')).toContainText('Clarification needed');
  await expect(page.getByTestId('phone-checks')).toContainText('Details conflict');
  await reply(page, correct);
  await expect(page.getByTestId('phone-session-status')).toContainText('confirmation needed');
  await reply(page, 'confirm handover');
  await expect(page.getByTestId('phone-session-status')).toContainText(
    'Explanation matched and confirmed',
  );
  await expect(page.locator('.phone-transcript')).toContainText('Typed rehearsal · no audio');
  await expect(page.locator('.phone-transcript')).toContainText(
    'I will send all ten parcels after 3 PM.',
  );
  await expect(page.getByTestId('phone-session-status')).not.toContainText('Call connected');
  await page.getByTestId('phone-apply').click();
  await expect(page.getByTestId('phone-apply')).toHaveText('Applied to board');
  await page.getByTestId('board-channel').click();
  await expect(page.getByTestId('phone-panel')).toBeHidden();
  for (const id of ['NAGPUR', 'J1', 'J2'])
    await expect(page.getByTestId(`item-${id}`)).toHaveAttribute('data-confirmed', 'true');
  expect(phoneRequests).toEqual([]);
});

test('revised instructions block old phone approval until reviewed and republished', async ({
  page,
}) => {
  await startRehearsal(page);
  await reply(page, correct);
  await reply(page, 'confirm handover');
  await page.getByTestId('board-channel').click();
  await page.getByTestId('edit-NAGPUR').click();
  await page.getByLabel('Not before', { exact: true }).fill('16:00');
  await page.getByTestId('save-item').click();
  await page.getByTestId('phone-channel').click();
  await expect(page.getByTestId('phone-stale')).toContainText('Instructions changed');
  await expect(page.getByTestId('phone-apply')).toBeDisabled();
  await expect(page.getByTestId('phone-rehearsal-text')).toBeDisabled();
  await expect(page.getByTestId('phone-publish')).toBeDisabled();
  await page.getByTestId('phone-approve').check();
  await page.getByTestId('phone-publish').click();
  await expect(page.getByTestId('phone-stale')).toHaveCount(0);
  await expect(page.getByTestId('phone-session-status')).toContainText(
    'Waiting for an explanation',
  );
  await expect(page.getByTestId('phone-current-prompt')).toContainText('16:00');
  await expect(page.getByTestId('phone-checks')).not.toContainText('Matched and confirmed');
  await reply(page, correct.replace('3 PM', '4 PM'));
  await reply(page, 'confirm handover');
  await page.getByTestId('phone-apply').click();
  await page.getByTestId('board-channel').click();
  await expect(page.getByTestId('item-NAGPUR')).toHaveAttribute('data-confirmed', 'true');
  await expect(page.getByTestId('item-NAGPUR')).toHaveAttribute('data-revision', '2');
});

test('independent local work is not overwritten by a phone session with unchanged instructions', async ({
  page,
}) => {
  await startRehearsal(page);
  await reply(page, correct);
  await page.getByTestId('board-channel').click();
  await page.getByTestId('incoming-transcript').fill('I will send all ten parcels after 3 PM.');
  await page.getByTestId('check-readback').click();
  await page.getByTestId('phone-channel').click();
  await expect(page.getByTestId('phone-local-changed')).toBeVisible();
  await expect(page.getByTestId('phone-apply')).toBeDisabled();
  await expect(page.getByTestId('phone-publish')).toHaveCount(0);
  await page.getByTestId('phone-new-session').click();
  await expect(page.getByTestId('phone-approve')).not.toBeChecked();
  await page.getByTestId('board-channel').click();
  await expect(page.getByTestId('item-J1')).toHaveAttribute('data-confirmed', 'false');
});

test('session survives reload and a newer reply in the same instruction version can be applied', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startRehearsal(page);
  await reply(page, 'I will send all ten parcels after 3 PM.');
  await page.getByTestId('phone-apply').click();
  await expect(page.getByTestId('phone-apply')).toBeDisabled();
  await reply(page, correct);
  await expect(page.getByTestId('phone-apply')).toBeEnabled();
  await page.reload();
  await page.getByTestId('phone-channel').click();
  await expect(page.getByTestId('phone-current-prompt')).toContainText('confirm handover');
  await expect(page.locator('.phone-transcript')).toContainText(
    'I will send all ten parcels after 3 PM.',
  );
  await expect(page.locator('.phone-transcript')).toContainText(correct);
  await expect(page.getByTestId('phone-mode')).toHaveText('Rehearsal · no phone call');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(1);
  await page
    .getByTestId('phone-panel')
    .screenshot({ path: testInfo.outputPath('phone-rehearsal-mobile.png') });
});

test('rehearsal works with no phone server at all, and after a reload', async ({ page }) => {
  await page.route('**/api/phone/**', (route) => route.abort());
  await startRehearsal(page);
  await expect(page.getByTestId('phone-readiness')).toHaveText('Live calling unavailable');
  await reply(page, 'I will send all ten parcels after 3 PM.');
  await expect(page.getByTestId('phone-session-status')).toContainText('Clarification needed');
  await page.reload();
  await page.getByTestId('phone-channel').click();
  await expect(page.getByTestId('phone-session-status')).toContainText('Clarification needed');
  await reply(page, correct);
  await reply(page, 'confirm handover');
  await page.getByTestId('phone-apply').click();
  await expect(page.getByTestId('phone-apply')).toHaveText('Applied to board');
  await expect(page.getByTestId('phone-request-error')).toHaveCount(0);
});

test('two tabs rehearse independently', async ({ page, context }) => {
  await startRehearsal(page);
  await reply(page, 'I will send all ten parcels after 3 PM.');
  const other = await context.newPage();
  await startRehearsal(other);
  await expect(other.getByTestId('phone-waiting-reply')).toBeVisible();
  await reply(other, correct);
  await expect(other.getByTestId('phone-session-status')).toContainText('confirmation needed');
  await page.reload();
  await page.getByTestId('phone-channel').click();
  await expect(page.getByTestId('phone-session-status')).toContainText('Clarification needed');
  await expect(page.locator('.phone-transcript')).not.toContainText(correct);
});

test('a rehearsal that cannot be restored says so and offers a new session', async ({ page }) => {
  await startRehearsal(page);
  await page.evaluate(() => {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith('vakya.phone-rehearsal.v1:')) sessionStorage.removeItem(key);
  });
  await page.reload();
  await page.getByTestId('phone-channel').click();
  await expect(page.getByTestId('phone-resume-message')).toContainText('could not be restored');
  await expect(page.getByTestId('phone-rehearsal-text')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start a new session', exact: true }).click();
  await page.getByTestId('phone-approve').check();
  await page.getByTestId('phone-publish').click();
  await reply(page, correct);
});

test('the app and rehearsal work on plain http, where crypto.randomUUID is missing', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(Crypto.prototype, 'randomUUID');
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await startRehearsal(page);
  await reply(page, correct);
  await reply(page, 'confirm handover');
  await expect(page.getByTestId('phone-session-status')).toContainText(
    'Explanation matched and confirmed',
  );
  expect(errors).toEqual([]);
});

for (const status of [401, 404, 410]) {
  test(`a live session lost with ${status} says so and can be replaced`, async ({ page }) => {
    const source = createDemoHandover();
    const at = new Date().toISOString();
    let gone = false;
    let session: PhoneSession;
    await page.route('**/api/phone/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith('/status'))
        return route.fulfill({
          json: {
            provider: 'vobiz',
            speechProvider: 'sarvam',
            liveConfigured: true,
            rehearsalAvailable: true,
            requiresToken: false,
            missing: [],
            invalid: [],
            inboundNumber: null,
            parser: 'local-rules',
          },
        });
      if (path === '/api/phone/sessions') {
        const state = request.postDataJSON().state;
        session = {
          id: 'mock-live-session',
          mode: 'live',
          version: 1,
          sourceInstructionKey: instructionKey(state),
          state,
          language: 'en-IN',
          currentPrompt: 'Explain the complete plan in your own words.',
          status: 'connected',
          outcome: 'pending',
          comparisons: compareHandover(source),
          turns: [],
          createdAt: at,
          updatedAt: at,
        };
        return route.fulfill({ json: { session, accessKey: 'fixture-session-access-only' } });
      }
      return gone
        ? route.fulfill({ status, json: { error: 'Gone.' } })
        : route.fulfill({ json: { session } });
    });
    await page.goto('/');
    await page.getByTestId('phone-channel').click();
    await page.getByRole('button', { name: 'Use live calling', exact: true }).click();
    await page.getByTestId('phone-approve').check();
    await page.getByTestId('phone-publish').click();
    await expect(page.getByTestId('phone-session-status')).toContainText('Call connected');
    await expect(page.getByTestId('phone-new-session')).toBeDisabled();
    gone = true;
    await expect(page.getByTestId('phone-session-lost')).toContainText('no longer available');
    await expect(page.getByTestId('phone-call')).toBeDisabled();
    await expect(page.getByTestId('phone-apply')).toBeDisabled();
    await page.getByTestId('phone-new-session').click();
    await expect(page.getByTestId('phone-session-lost')).toHaveCount(0);
    await expect(page.getByTestId('phone-approve')).not.toBeChecked();
  });
}

for (const speechProvider of ['sarvam', 'gnani'] as const) {
  test(`live UI with ${speechProvider} never auto-dials, preserves original ASR text, and requires an explicit expected call`, async ({
    page,
  }, testInfo) => {
    const source = createDemoHandover();
    const at = new Date().toISOString();
    let session: PhoneSession = {
      id: 'mock-live-session',
      mode: 'live',
      version: 1,
      sourceInstructionKey: instructionKey(source),
      state: source,
      language: 'en-IN',
      currentPrompt: 'Explain the complete plan in your own words.',
      status: 'ready',
      outcome: 'pending',
      comparisons: compareHandover(source),
      turns: [
        {
          id: 'agent-1',
          role: 'agent',
          text: 'Explain the complete plan in your own words.',
          source: 'system',
          at,
          version: 1,
        },
      ],
      createdAt: at,
      updatedAt: at,
    };
    let calls = 0;
    let createToken = '';
    await page.route('**/api/phone/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith('/status'))
        return route.fulfill({
          json: {
            provider: 'vobiz',
            speechProvider,
            liveConfigured: true,
            rehearsalAvailable: true,
            requiresToken: true,
            missing: [],
            invalid: [],
            inboundNumber: null,
            parser: 'local-rules',
          },
        });
      if (path === '/api/phone/sessions' && request.method() === 'POST') {
        const body = request.postDataJSON();
        createToken = request.headers().authorization;
        session = {
          ...session,
          state: body.state,
          sourceInstructionKey: instructionKey(body.state),
          comparisons: compareHandover(body.state),
        };
        return route.fulfill({ json: { session, accessKey: 'fixture-session-access-only' } });
      }
      if (path.endsWith('/call')) {
        calls++;
        expect(request.postDataJSON()).toMatchObject({ to: '+919999999999', consent: true });
        expect(request.headers()['x-phone-session-key']).toBe('fixture-session-access-only');
        session = {
          ...session,
          status: 'connected',
          updatedAt: new Date().toISOString(),
          turns: [
            ...session.turns,
            {
              id: 'worker-original',
              role: 'worker',
              text: 'I said eight, not eighteen.',
              source: 'phone-asr',
              at,
              version: 1,
            },
          ],
        };
        return route.fulfill({ json: { session } });
      }
      return route.fulfill({ json: { session } });
    });
    await page.goto('/');
    await expect(page.getByTestId('phone-panel')).toBeHidden();
    expect(calls).toBe(0);
    await page.getByTestId('phone-channel').click();
    await expect(page.getByTestId('phone-speech-provider')).toContainText(
      speechProvider === 'sarvam' ? 'Sarvam' : 'Gnani',
    );
    await expect(page.getByTestId('phone-readiness')).toHaveText('Server configured');
    await page.getByRole('button', { name: 'Use live calling', exact: true }).click();
    await expect(page.getByTestId('phone-mode')).not.toHaveClass(/is-connected/);
    await page.screenshot({
      path: testInfo.outputPath(`mock-configured-${speechProvider}.png`),
      fullPage: true,
    });
    await page.getByTestId('phone-access-token').fill('fixture-deployment-access-only');
    await page.getByTestId('phone-approve').check();
    await page.getByTestId('phone-publish').click();
    await expect(page.getByTestId('phone-call')).toBeDisabled();
    expect(createToken).toBe('Bearer fixture-deployment-access-only');
    expect(calls).toBe(0);
    await page.getByTestId('board-channel').click();
    await page.getByTestId('phone-channel').click();
    await expect(page.getByTestId('phone-access-token')).toHaveValue(
      'fixture-deployment-access-only',
    );
    await page.getByTestId('phone-number').fill('+919999999999');
    await expect(page.getByTestId('phone-call')).toBeDisabled();
    await page.getByTestId('phone-call-consent').check();
    await page.getByTestId('phone-call').click();
    await expect(page.getByTestId('phone-session-status')).toContainText('Call connected');
    await expect(page.getByTestId('phone-mode')).toHaveClass(/is-connected/);
    await expect(page.getByTestId('phone-latest-reply')).toContainText('Original recognized words');
    await expect(page.locator('.phone-transcript')).toContainText('Original recognized words');
    await expect(page.locator('.phone-transcript')).toContainText('I said eight, not eighteen.');
    await page.screenshot({
      path: testInfo.outputPath(`mock-connected-${speechProvider}.png`),
      fullPage: true,
    });
    expect(calls).toBe(1);
    await page.reload();
    await page.getByTestId('phone-channel').click();
    await expect(page.getByTestId('phone-session-status')).toContainText('Call connected');
    await expect(page.getByTestId('phone-access-token')).toHaveValue('');
    await expect(page.getByTestId('phone-call')).toBeDisabled();
    expect(calls).toBe(1);
  });
}
