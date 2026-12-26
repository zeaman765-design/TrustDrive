/**
 * Playwright E2E specification for TrustDrive (run against live local stack).
 * Prerequisites: PostgreSQL, Hardhat local node, Backend (:3000), Frontend (:5173).
 */
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore — Playwright is an optional external E2E runner
import { test, expect } from '@playwright/test';

const FRONTEND_URL = process.env.E2E_FRONTEND_URL ?? 'http://localhost:5173';

test.describe('TrustDrive Full-Stack E2E', () => {
  test('redirects unauthenticated users from protected dashboard to /login', async ({ page }) => {
    await page.goto(`${FRONTEND_URL}/dashboard/authority`);
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { name: /Sign in to TrustDrive/i })).toBeVisible();
  });

  test('logs in as Licensing Authority, redirects to dashboard, and attaches Idempotency-Key on cycle start', async ({
    page,
  }) => {
    await page.goto(`${FRONTEND_URL}/login`);
    await page.getByLabel(/Email Address/i).fill('authority@trustdrive.local');
    await page.getByLabel(/Password/i).fill(process.env.E2E_AUTHORITY_PASSWORD ?? 'TrustDriveSeed!2026');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/dashboard\/authority/);
    await page.goto(`${FRONTEND_URL}/workflows/training`);

    const [req] = await Promise.all([
      page.waitForRequest(
        (r: { url: () => string; method: () => string }) =>
          r.url().includes('/api/v1/cycles') && r.method() === 'POST'
      ),
      page.getByRole('button', { name: /Start Cycle/i }).click(),
    ]);

    expect(req.headers()['idempotency-key']).toBeTruthy();
  });

  test('public verification page renders NOT FOUND cleanly without login', async ({ page }) => {
    const unknownId =
      '0x0000000000000000000000000000000000000000000000000000000000000999';
    await page.goto(`${FRONTEND_URL}/verify/${unknownId}`);
    await expect(page.getByText(/LICENSE NOT FOUND/i)).toBeVisible();
  });
});
