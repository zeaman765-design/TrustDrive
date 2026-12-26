import { expect, test } from '@playwright/test';

const LOCAL_PASSWORD = process.env.E2E_LOCAL_PASSWORD ?? 'TrustDriveLocal2026!';
const TARGET_LICENSE_ID = '1c8c55b9-b39d-4c62-b868-ffe92ae710df';
const TARGET_ON_CHAIN_ID =
  '0xea16b949ac75d2f1dd47daf689306a3e0e68c598719216074cdfca505612a402';

test.describe('Phase 3B.3.1 — Suspension and Reinstatement E2E', () => {
  test('suspends target license, verifies SUSPENDED, reinstates target license, and verifies ACTIVE', async ({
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

    // 3. Submit suspension once
    await page.locator('#statusReason').fill('E2E controlled suspension test');
    await page.getByRole('button', { name: /Suspend License/i }).click();

    const [suspendRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/licenses/${TARGET_LICENSE_ID}/suspend`) &&
          res.request().method() === 'POST'
      ),
      page.getByRole('button', { name: /Confirm Suspend/i }).click(),
    ]);

    expect([200, 202]).toContain(suspendRes.status());
    const suspendBody = (await suspendRes.json()) as {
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
    await expect(page.locator('span', { hasText: /^SUSPENDED$/ })).toBeVisible();

    // 4. Public verification after suspension
    await page.goto(`/verify/${encodeURIComponent(TARGET_ON_CHAIN_ID)}`);
    await expect(page.getByText(/INVALID \/ INACTIVE LICENSE/i)).toBeVisible();
    await expect(page.locator('span', { hasText: /^SUSPENDED$/ })).toBeVisible();
    await expect(page.getByText(/^VALID LICENSE$/i)).toHaveCount(0);

    // 5. Return to License Status workflow & verify SUSPENDED
    await page.goto('/workflows/status');
    await expect(licSelect.locator(`option[value="${TARGET_LICENSE_ID}"]`)).toBeAttached();
    await licSelect.selectOption(TARGET_LICENSE_ID);
    await expect(page.locator('span', { hasText: /^SUSPENDED$/ })).toBeVisible();

    // 6. Submit reinstatement once
    await page.getByRole('button', { name: /Reinstate License/i }).click();

    const [reinstateRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/licenses/${TARGET_LICENSE_ID}/reinstate`) &&
          res.request().method() === 'POST'
      ),
      page.getByRole('button', { name: /Confirm Reinstate/i }).click(),
    ]);

    expect([200, 202]).toContain(reinstateRes.status());
    const reinstateBody = (await reinstateRes.json()) as {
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
    await expect(page.locator('span', { hasText: /^ACTIVE$/ })).toBeVisible();

    // 7. Public verification after reinstatement
    await page.goto(`/verify/${encodeURIComponent(TARGET_ON_CHAIN_ID)}`);
    await expect(page.getByText(/^VALID LICENSE$/i)).toBeVisible();
    await expect(page.locator('span', { hasText: /^ACTIVE$/ })).toBeVisible();

    console.log(
      JSON.stringify({
        suspendTx: suspendBody.transaction,
        reinstateTx: reinstateBody.transaction,
      })
    );
  });
});
