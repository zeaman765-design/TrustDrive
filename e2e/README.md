# TrustDrive Full-Stack E2E Tests

This directory contains Playwright E2E test specifications (`trustdrive.e2e.spec.ts`) covering the full React + Express + PostgreSQL + Hardhat local stack:

1. **Login, Role Redirect & Protected Route Guard:** Verifies unauthenticated redirects to `/login`, operational role sign-in, and `RoleRoute` enforcement.
2. **Public Verification (`/verify/:licenseId`):** Verifies `ACTIVE`, `REVOKED`, `EXPIRED`, and `NOT FOUND` states without authentication or PII leakage.
3. **Licensing Workflow & `Idempotency-Key`:** Verifies form validation and `Idempotency-Key` header attachment on state-changing requests.

## Running Against Local Stack

1. Follow `docs/DEMO_RUNBOOK.md` to start PostgreSQL, Hardhat node, Backend (`http://localhost:3000`), and Frontend (`http://localhost:5173`).
2. Install Playwright in a separate tools directory or run `npx playwright test e2e/trustdrive.e2e.spec.ts`.
