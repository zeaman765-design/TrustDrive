import { expect, test } from '@playwright/test';

const LOCAL_PASSWORD = process.env.E2E_LOCAL_PASSWORD ?? 'TrustDriveLocal2026!';
const ISSUED_LICENSE_ID = '1c8c55b9-b39d-4c62-b868-ffe92ae710df';
const ISSUED_LICENSE_NUMBER = 'TD-C2-2026-21EB0632';
const ISSUED_ON_CHAIN_ID =
  '0xea16b949ac75d2f1dd47daf689306a3e0e68c598719216074cdfca505612a402';
const TARGET_APPLICANT_NAME = 'Dawit Tesfaye (E2E Sim)';
const TARGET_NID = 'TEST-NID-E2E-1798314027119';

test.describe('Phase 3B.2.3 — Digital Card & Public Verification', () => {
  test('verifies digital license card and unauthenticated zero-PII public verification', async ({
    page,
  }) => {
    // 1. Log in as Licensing Authority and open Digital License card
    await page.goto('/login');
    await page.getByLabel(/Email Address/i).fill('authority.test@trustdrive.local');
    await page.getByLabel(/Password/i).fill(LOCAL_PASSWORD);
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/dashboard\/authority/);

    await page.goto(`/license/${ISSUED_LICENSE_ID}`);
    await expect(
      page.locator('dd', { hasText: ISSUED_LICENSE_NUMBER })
    ).toBeVisible();
    await expect(
      page.locator('span', { hasText: /^ACTIVE$/ })
    ).toBeVisible();
    await expect(page.locator('svg').first()).toBeVisible();

    // 2. Sign out and verify QR target publicly (unauthenticated, zero PII)
    await page.getByRole('button', { name: /Sign Out/i }).click();
    await expect(page).toHaveURL(/\/login/);

    await page.goto(`/verify/${encodeURIComponent(ISSUED_ON_CHAIN_ID)}`);
    await expect(page.getByText(/VALID LICENSE/i)).toBeVisible();
    await expect(
      page.locator('span', { hasText: /^ACTIVE$/ })
    ).toBeVisible();
    await expect(page.getByText(ISSUED_LICENSE_NUMBER)).toBeVisible();
    await expect(page.getByText(/Category 2/i)).toBeVisible();

    await expect(page.getByText(TARGET_APPLICANT_NAME)).toHaveCount(0);
    await expect(page.getByText(TARGET_NID)).toHaveCount(0);
  });
});
