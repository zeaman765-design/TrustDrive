import { expect, test } from '@playwright/test';

const LOCAL_PASSWORD = process.env.E2E_LOCAL_PASSWORD ?? 'TrustDriveLocal2026!';

test.describe.serial('Phase 3B.2.1 — Applicant Registration & Initial Qualification', () => {
  const uniqueNid = `TEST-NID-E2E-${Date.now()}`;
  const fullName = 'Dawit Tesfaye (E2E Sim)';
  const dob = '1995-04-18';

  let applicantId = '';
  let cycleId = '';
  let txId = '';
  let txHash: string | null = null;
  let txStatus = '';

  test('Authority login, applicant registration, INITIAL cycle creation, and Driving School visibility', async ({
    page,
  }) => {
    // Test A: Authority login
    await page.goto('/login');
    await page.getByLabel(/Email Address/i).fill('authority.test@trustdrive.local');
    await page.getByLabel(/Password/i).fill(LOCAL_PASSWORD);
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/dashboard\/authority/);
    await expect(
      page.getByRole('heading', { name: /Licensing Authority Dashboard/i })
    ).toBeVisible();

    // Test B: Register unique simulated applicant
    await page.goto('/workflows/applicants');
    await expect(
      page.getByRole('heading', { name: /Applicant \/ Driver Registration/i })
    ).toBeVisible();

    await page.getByLabel(/Simulated National ID/i).fill(uniqueNid);
    await page.getByLabel(/Full Name/i).fill(fullName);
    await page.getByLabel(/Date of Birth/i).fill(dob);

    const [createApplicantRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes('/api/v1/applicants') &&
          res.request().method() === 'POST'
      ),
      page.getByRole('button', { name: /Register Applicant/i }).click(),
    ]);

    expect(createApplicantRes.status()).toBe(201);
    const createdApplicant = (await createApplicantRes.json()) as {
      id: string;
      nationalIdNumber: string;
      fullName: string;
    };
    applicantId = createdApplicant.id;
    expect(applicantId).toBeTruthy();
    expect(createdApplicant.nationalIdNumber).toBe(uniqueNid);

    await expect(page.getByText(uniqueNid)).toBeVisible();
    await expect(page.getByText(fullName, { exact: true }).first()).toBeVisible();

    // Test C: Start INITIAL qualification cycle
    await page.goto('/workflows/training');
    await expect(
      page.getByRole('heading', { name: /Training & Qualification Cycles/i })
    ).toBeVisible();

    await page.getByLabel(/^Applicant/i).selectOption(applicantId);
    await page.getByLabel(/Category \(1-6\)/i).fill('2');
    await page.getByLabel(/Cycle Type/i).selectOption('INITIAL');

    const [startCycleRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes('/api/v1/cycles') &&
          res.request().method() === 'POST'
      ),
      page.getByRole('button', { name: /Start Cycle/i }).click(),
    ]);

    expect([200, 202]).toContain(startCycleRes.status());
    const cycleBody = (await startCycleRes.json()) as {
      cycle: { id: string; status: string; cycleType: string; category: number };
      transaction: { id: string; txHash: string | null; status: string };
    };

    cycleId = cycleBody.cycle.id;
    txId = cycleBody.transaction.id;
    txHash = cycleBody.transaction.txHash;
    txStatus = cycleBody.transaction.status;

    expect(cycleId).toBeTruthy();
    expect(cycleBody.cycle.status).toBe('IN_PROGRESS');
    expect(cycleBody.cycle.cycleType).toBe('INITIAL');
    expect(txId).toBeTruthy();

    // Verify TxStatusCard confirms on-chain state
    await expect(page.getByText(/Blockchain Transaction \(startInitialCycle\)/i)).toBeVisible();
    await expect(page.getByText('CONFIRMED').first()).toBeVisible({ timeout: 20_000 });

    // Sign out as Licensing Authority
    await page.getByRole('button', { name: /Sign Out/i }).click();
    await expect(page).toHaveURL(/\/login/);

    // Test D: Driving School login and visibility (do NOT submit training completion)
    await page.getByLabel(/Email Address/i).fill('school.test@trustdrive.local');
    await page.getByLabel(/Password/i).fill(LOCAL_PASSWORD);
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/dashboard\/school/);
    await expect(page.getByText(uniqueNid).first()).toBeVisible();
    await expect(page.getByText(fullName, { exact: true }).first()).toBeVisible();

    console.log(
      JSON.stringify({
        uniqueNid,
        applicantId,
        cycleId,
        cycleStatus: cycleBody.cycle.status,
        txId,
        txHash,
        txStatus,
      })
    );
  });
});
