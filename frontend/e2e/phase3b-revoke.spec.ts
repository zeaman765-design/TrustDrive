import { expect, test } from '@playwright/test';

const LOCAL_PASSWORD = process.env.E2E_LOCAL_PASSWORD ?? 'TrustDriveLocal2026!';
const TARGET_LICENSE_ID = '1c8c55b9-b39d-4c62-b868-ffe92ae710df';
const TARGET_LICENSE_NUMBER = 'TD-C2-2026-21EB0632';
const TARGET_ON_CHAIN_ID =
  '0xea16b949ac75d2f1dd47daf689306a3e0e68c598719216074cdfca505612a402';
const TARGET_APPLICANT_NAME = 'Dawit Tesfaye (E2E Sim)';
const TARGET_NID = 'TEST-NID-E2E-1798314027119';

test.describe('Phase 3B.3.2 — Permanent License Revocation E2E', () => {
  test('revokes target license once, verifies irreversibility, digital card, and zero-PII public verification', async ({
    page,
  }) => {
    // 1. Log in as Licensing Authority
    await page.goto('/login');
    await page.getByLabel(/Email Address/i).fill('authority.test@trustdrive.local');
    await page.getByLabel(/Password/i).fill(LOCAL_PASSWORD);
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/dashboard\/authority/);

    // 2. Open License Status workflow & locate exact target license
    await page.goto('/workflows/status');
    const licSelect = page.locator('#statusLic');
    await expect(licSelect.locator(`option[value="${TARGET_LICENSE_ID}"]`)).toBeAttached();
    await licSelect.selectOption(TARGET_LICENSE_ID);
    await expect(page.locator('span', { hasText: /^ACTIVE$/ })).toBeVisible();

    // 3. Submit permanent revocation once
    await page.locator('#statusReason').fill('E2E controlled permanent revocation test');
    await page.getByRole('button', { name: /Revoke Permanently/i }).click();

    const [revokeRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/licenses/${TARGET_LICENSE_ID}/revoke`) &&
          res.request().method() === 'POST'
      ),
      page.getByRole('button', { name: /Yes, Revoke Permanently/i }).click(),
    ]);

    expect([200, 202]).toContain(revokeRes.status());
    const revokeBody = (await revokeRes.json()) as {
      license: { status: string };
      transaction: {
        id: string;
        txHash: string | null;
        blockNumber: string | null;
        confirmations: number;
        status: string;
      };
    };

    await expect(page.getByText('CONFIRMED').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('span', { hasText: /^REVOKED$/ })).toBeVisible();

    // 4. Verify irreversibility through existing UI (reinstatement rejected with 409)
    await page.getByRole('button', { name: /Reinstate License/i }).click();
    const [reinstateRejectRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/licenses/${TARGET_LICENSE_ID}/reinstate`) &&
          res.request().method() === 'POST'
      ),
      page.getByRole('button', { name: /Confirm Reinstate/i }).click(),
    ]);

    expect(reinstateRejectRes.status()).toBe(409);
    await expect(page.getByText(/Cannot reinstate license in status REVOKED/i)).toBeVisible();
    await expect(page.locator('span', { hasText: /^REVOKED$/ })).toBeVisible();

    // 5. Verify Digital License page displays REVOKED
    await page.goto(`/license/${TARGET_LICENSE_ID}`);
    await expect(page.locator('dd', { hasText: TARGET_LICENSE_NUMBER })).toBeVisible();
    await expect(page.locator('span', { hasText: /^REVOKED$/ })).toBeVisible();

    // 6. Sign out and verify Public Verification rejects REVOKED license with zero PII
    await page.getByRole('button', { name: /Sign Out/i }).click();
    await expect(page).toHaveURL(/\/login/);

    await page.goto(`/verify/${encodeURIComponent(TARGET_ON_CHAIN_ID)}`);
    await expect(page.getByText(/INVALID \/ INACTIVE LICENSE/i)).toBeVisible();
    await expect(page.locator('span', { hasText: /^REVOKED$/ })).toBeVisible();
    await expect(page.getByText(TARGET_LICENSE_NUMBER)).toBeVisible();
    await expect(page.getByText(/^VALID LICENSE$/i)).toHaveCount(0);
    await expect(page.getByText(TARGET_APPLICANT_NAME)).toHaveCount(0);
    await expect(page.getByText(TARGET_NID)).toHaveCount(0);

    console.log(JSON.stringify({ revokeTx: revokeBody.transaction }));
  });
});
