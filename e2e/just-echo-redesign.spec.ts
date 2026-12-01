import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';

/**
 * Just Echo redesign smoke (run against staging after deploy).
 *
 *   E2E_BASE_URL=https://staging.tryechome.com CI=1 \
 *   E2E_NEW_USER_EMAIL=... E2E_NEW_USER_PASSWORD=... \
 *   npx playwright test e2e/just-echo-redesign.spec.ts
 *
 * The account must have no kits and must be on the Just Echo shell (JUST_ECHO_USERS).
 * The upload makes the account non-new, so use a fresh account (or reset it) per run.
 * Setting CI=1 stops the config from starting a local dev server.
 *
 * Upload tests need e2e/fixtures/just-echo-sample.mp4 (gitignored).
 * Build it with: e2e/fixtures/make-just-echo-fixture.sh
 */

const EMAIL = process.env.E2E_NEW_USER_EMAIL;
const PASSWORD = process.env.E2E_NEW_USER_PASSWORD;
const FIXTURE = path.join(__dirname, 'fixtures', 'just-echo-sample.mp4');
const HAS_FIXTURE = fs.existsSync(FIXTURE);

// Processing takes minutes. The app itself gives up polling after an hour.
const STEP_TIMEOUT = 10 * 60_000;
const DONE_TIMEOUT = 25 * 60_000;

const STEP_LABELS = [
  'Listened to your video',
  'Finding your best moments',
  'Cutting clips with captions',
  'Writing posts, the carousel and the blog',
];

// No retries: a retry re-uploads and the first-visit test then fails on a non-new account.
test.describe.configure({ mode: 'serial', retries: 0 });

test.describe('Just Echo redesign', () => {
  test.skip(!EMAIL || !PASSWORD, 'Set E2E_NEW_USER_EMAIL and E2E_NEW_USER_PASSWORD (an account with no kits).');

  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await (await browser.newContext()).newPage();
    await page.goto('/auth/login');
    await page.locator('#email').fill(EMAIL as string);
    await page.locator('#password').fill(PASSWORD as string);
    await page.getByRole('button', { name: /^sign in$/i }).click();
    await page.waitForURL(/\/app/, { timeout: 30_000 });
  });

  test.afterAll(async () => {
    await page?.context().close();
  });

  const stepItem = (label: string) => page.getByRole('listitem').filter({ hasText: label });

  test('a new user sees the first-visit screen', async () => {
    await page.goto('/app');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Talk for 10 minutes. Get a week of content.');
    await expect(page.getByRole('button', { name: 'Choose a video' })).toBeVisible();
    // The sample panel is open on the right, so the card under the chat is a slim link.
    await expect(page.getByRole('button', { name: /See how Echo works/ })).toBeVisible();
    await expect(page.locator('[data-echo-input]')).toBeVisible();
  });

  test('the sample shows by default, closes, and reopens from the first-visit card', async () => {
    await page.goto('/app');
    const makeOwn = page.getByRole('button', { name: 'Make your own' });
    // A user with no kits gets the sample on the right without clicking anything.
    await expect(page.getByText('Sample', { exact: true })).toBeVisible();
    await expect(makeOwn).toBeVisible();
    // Exactly one animation: the panel's. The card under the chat is a slim link.
    await expect(page.locator('[data-breakdown]')).toHaveCount(1);
    await expect(page.locator('[data-side] [data-breakdown]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /See how Echo works/ })).toBeVisible();

    // Closing it stays closed for the session.
    await page.getByRole('region', { name: 'Sample kit' }).getByRole('button', { name: 'Close' }).click();
    await expect(makeOwn).toBeHidden();
    // Closed: the card shows the one animation inline.
    await expect(page.locator('[data-breakdown]')).toHaveCount(1);
    await expect(page.locator('[data-side] [data-breakdown]')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Choose a video' })).toBeVisible();
    await expect(makeOwn).toBeHidden();
    await expect(page.locator('[data-breakdown]')).toHaveCount(1);

    // The first-visit card reopens it, and so does the card's Open the sample kit button.
    await page.getByRole('button', { name: 'Open the sample kit' }).click();
    await expect(makeOwn).toBeVisible();
    await makeOwn.click();
    await expect(makeOwn).toBeHidden();
    // The animation shows stills only, so nothing plays or loads video.
    await page.getByRole('button', { name: 'Open the sample kit' }).click();
    await expect(page.getByRole('heading', { name: 'How Echo works' })).toBeVisible();
    await expect(page.locator('[data-breakdown]')).toHaveCount(1);
    await expect(page.locator('[data-breakdown] [data-moment-card]')).toHaveCount(3);
    await expect(page.locator('[data-breakdown] video')).toHaveCount(0);
    await makeOwn.click();
    await expect(makeOwn).toBeHidden();
  });

  test('a short video uploads with the Clips and Posts chips and shows the length hint', async () => {
    test.skip(!HAS_FIXTURE, 'Fixture missing. Run e2e/fixtures/make-just-echo-fixture.sh');
    test.setTimeout(10 * 60_000);

    await page.goto('/app');
    const outputs = page.getByRole('group', { name: 'Outputs' });
    for (const name of ['Clips', 'Posts']) {
      const chip = outputs.getByRole('button', { name, exact: true });
      if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
    }

    await page.getByTestId('first-visit-video-input').setInputFiles(FIXTURE);

    // Not blocked: the progress card (an in-flight job) appears after the pick.
    const card = page.locator('[aria-busy="true"]').filter({ hasText: /elapsed/ });
    await expect(card).toBeVisible({ timeout: 5 * 60_000 });
    await expect(page.getByText(/too short/i)).toHaveCount(0);

    // R5: the fixture is under 5 minutes, so useEchoVideoUpload sets durationHint, which EchoBox
    // renders as its own <p>. The static FirstVisit copy ("... works best. Phone video is perfect.")
    // is unmounted once the thread shows, and this regex needs the whole text to be the hint.
    await expect(page.getByText(/^5 to 30 minutes works best$/)).toBeVisible();
    await expect(page.getByText(/Phone video is perfect/)).toHaveCount(0);

    // The progress card is up.
    await expect(stepItem('Listened to your video')).toBeVisible({ timeout: 5 * 60_000 });
    await expect(page.getByText(/elapsed/)).toBeVisible();
  });

  test('the progress card advances', async () => {
    test.skip(!HAS_FIXTURE, 'Fixture missing. Run e2e/fixtures/make-just-echo-fixture.sh');
    test.setTimeout(STEP_TIMEOUT + 60_000);

    // Done steps render a check icon and no pulse; active ones set aria-current="step".
    // A later step becoming active, or the job finishing, proves progress.
    await expect
      .poll(
        async () => {
          const active = await page.locator('li[aria-current="step"]').allTextContents();
          const finished = (await page.getByText('Your video is ready').count()) > 0 || (await page.getByText(/Best one/).count()) > 0;
          return finished || active.some((t) => !t.includes(STEP_LABELS[0]));
        },
        { timeout: STEP_TIMEOUT, intervals: [5_000] },
      )
      .toBe(true);
  });

  test('reloading mid-job restores the progress card', async () => {
    test.skip(!HAS_FIXTURE, 'Fixture missing. Run e2e/fixtures/make-just-echo-fixture.sh');
    test.setTimeout(3 * 60_000);

    const inProgress = page.locator('[aria-busy="true"]').filter({ hasText: /elapsed/ });
    if ((await inProgress.count()) === 0) {
      test.skip(true, 'The job already finished before the reload check. Nothing mid-job to restore.');
    }
    await page.reload();
    await expect(inProgress.or(page.getByText(/Best one|Your video is ready/))).toBeVisible({ timeout: 60_000 });
    // Either way the job card is back, not the empty first-visit screen.
    await expect(page.getByRole('heading', { level: 1, name: /Talk for 10 minutes/ })).toHaveCount(0);
  });

  test('the result card shows scored clips, best first', async () => {
    test.skip(!HAS_FIXTURE, 'Fixture missing. Run e2e/fixtures/make-just-echo-fixture.sh');
    test.setTimeout(DONE_TIMEOUT + 60_000);

    // Since #326 the score sits on the thumbnail and "Best one" is a pill under the first clip.
    await expect(page.getByText('Best one', { exact: true }).first()).toBeVisible({ timeout: DONE_TIMEOUT });
    await expect(page.getByText('Scored out of 100, best first')).toBeVisible();

    // Score badges are plain numbers (durations like 0:42 share the class). Read them in DOM order.
    const badges = await page.locator('.je-mono').allTextContents();
    const scores = badges
      .map((t) => /^(\d{1,3})$/.exec(t.trim())?.[1])
      .filter((s): s is string => !!s)
      .map(Number);
    expect(scores.length).toBeGreaterThan(0);
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i], `score ${i} (${scores.join(', ')}) should not exceed the one before`).toBeLessThanOrEqual(scores[i - 1]);
    }
  });
});
