import { expect, test } from '@playwright/test';

const LOCAL_PASSWORD = process.env.E2E_LOCAL_PASSWORD ?? 'TrustDriveLocal2026!';
const TARGET_APPLICANT_ID = '5e28b327-e426-4bbb-a36a-a32898775b42';
const TARGET_CYCLE_ID = '0b3b1d08-8e6c-4ae2-961a-63a0b435181c';

test.describe('Phase 3B.2.2 — Authority Verification (Read-Only)', () => {
  test('Licensing Authority sees completed training and PASSED exam cycle ready for issuance', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel(/Email Address/i).fill('authority.test@trustdrive.local');
    await page.getByLabel(/Password/i).fill(LOCAL_PASSWORD);
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/dashboard\/authority/);

    const [cycleFetch] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes('/api/v1/cycles') && res.request().method() === 'GET'
      ),
      page.goto('/workflows/issue'),
    ]);

    expect(cycleFetch.status()).toBe(200);
    const cycleList = (await cycleFetch.json()) as {
      items: Array<{
        id: string;
        applicantId: string;
        status: string;
        trainingCompleted: boolean;
        examResult: string;
      }>;
    };

    const verifiedCycle = cycleList.items.find((c) => c.id === TARGET_CYCLE_ID);
    expect(verifiedCycle).toBeDefined();
    expect(verifiedCycle?.applicantId).toBe(TARGET_APPLICANT_ID);
    expect(verifiedCycle?.trainingCompleted).toBe(true);
    expect(verifiedCycle?.examResult).toBe('PASSED');
    expect(verifiedCycle?.status).toBe('IN_PROGRESS');

    await expect(
      page.locator(`#issueCycle option[value="${TARGET_CYCLE_ID}"]`)
    ).toBeAttached();
  });
});
