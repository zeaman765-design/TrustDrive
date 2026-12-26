import { expect, test } from '@playwright/test';

test.describe('TrustDrive Safe E2E Smoke Suite', () => {
  test('frontend application loads', async ({ page }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: /Public License Verification/i })
    ).toBeVisible();
  });

  test('login page renders', async ({ page }) => {
    await page.goto('/login');
    await expect(
      page.getByRole('heading', { name: /Sign in to TrustDrive/i })
    ).toBeVisible();
    await expect(page.getByLabel(/Email Address/i)).toBeVisible();
    await expect(page.getByLabel(/Password/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Sign In/i })).toBeVisible();
  });

  test('invalid login displays error without creating data', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/Email Address/i).fill('nonexistent.smoke@trustdrive.local');
    await page.getByLabel(/Password/i).fill('InvalidSmokePass123!');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText(/Invalid email or password/i)).toBeVisible();
  });

  test('public verification page renders', async ({ page }) => {
    await page.goto('/verify');
    await expect(
      page.getByRole('heading', { name: /Public License Verification/i })
    ).toBeVisible();
    await expect(
      page.getByLabel(/License ID or verification hash/i)
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^Verify$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Scan QR/i })).toBeVisible();
  });

  test('unknown license ID displays LICENSE NOT FOUND', async ({ page }) => {
    const unknownId =
      '0x0000000000000000000000000000000000000000000000000000000000000999';
    await page.goto(`/verify/${unknownId}`);
    await expect(page.getByText(/LICENSE NOT FOUND/i)).toBeVisible();
    await expect(
      page.getByText(/No matching license record exists for the supplied identifier\./i)
    ).toBeVisible();
  });
});
