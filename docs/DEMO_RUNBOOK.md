# TrustDrive Local Deployment & Live Demo Runbook

## 1. Reproducible Local Startup Sequence

1. **PostgreSQL & Prisma Setup (`backend/`):**
   ```powershell
   cd backend
   npm run prisma:generate
   npm run db:migrate
   npm run db:seed
   ```
2. **Local Blockchain & Contract Deployment (`contracts/`):**
   ```powershell
   # Terminal 1 (keep running)
   cd contracts
   npm run node

   # Terminal 2
   cd contracts
   npm run deploy:local
   ```
   Record the deployed `TrustDriveLicensing` address from `contracts/ignition/deployments/chain-31337/deployed_addresses.json`.
3. **Sync ABI & Start Backend (`backend/`):**
   ```powershell
   cd backend
   npm run abi:sync
   npm run dev
   ```
4. **Start Frontend (`frontend/`):**
   ```powershell
   cd frontend
   npm run dev
   ```
   Open `http://localhost:5173`.

---

## 2. Synthetic Demo Accounts (`backend/prisma/seed.ts`)

*(Test-only `@trustdrive.local` accounts. Note: `seed.ts` stores non-login placeholder password hashes by default; for interactive login demos, set bcrypt password hashes for these accounts in your local test DB or create local test users.)*

| Role | Seeded Email | Hardhat Account |
|---|---|---|
| `LICENSING_AUTHORITY` | `authority.test@trustdrive.local` | Account `#1` |
| `DRIVING_SCHOOL` | `school.test@trustdrive.local` | Account `#2` |
| `EXAMINER` | `examiner.test@trustdrive.local` | Account `#3` |
| `VERIFIER` | `verifier.test@trustdrive.local` | Account `#4` |
| `ADMINISTRATOR` / `DRIVER` | UI-only preview buttons on `/login` | None (`DEFAULT_ADMIN_ROLE` isolated) |

---

## 3. 5–7 Minute Live Demo Script

1. **Applicant Registration (1 min):** Sign in as `LICENSING_AUTHORITY` → `/workflows/applicants` → register a simulated driver (note off-chain PII + generated `bytes32` ID).
2. **Start Qualification Cycle & Record Training (1 min):** Go to `/workflows/training` → start `INITIAL` cycle (Category `2`). Sign in as `DRIVING_SCHOOL` → record training completion (`PENDING → BROADCAST → MINED → CONFIRMED`).
3. **Examination (1 min):** Sign in as `EXAMINER` → `/workflows/exams` → submit `FAILED` (optional retake demo) then `PASSED`.
4. **License Issuance & Digital QR Card (1.5 min):** Sign in as `LICENSING_AUTHORITY` → `/workflows/issue` → issue license → open **Digital License & QR** (`/license/:id`).
5. **Public Verification (1 min):** Open `/verify/:licenseId` (unauthenticated) → confirm `VALID LICENSE` / `ACTIVE` status with zero PII exposed.
6. **Suspension / Revocation & Idempotency (1 min):** Return to `/workflows/status` → suspend, reinstate, or revoke license → refresh `/verify/:licenseId` to show immediate status update. Demonstrate `Idempotency-Key` protection against duplicate submissions.

---

## 4. Troubleshooting Checklist

- **Port `8545` / `3000` / `5173` in use:** Check active processes with `Get-NetTCPConnection -LocalPort 8545` and stop stale terminals.
- **Database connection failure:** Verify PostgreSQL service is running and `DATABASE_URL` in `backend/.env` matches your local database.
- **Chain ID mismatch or missing contract bytecode:** Ensure `npm run node` is running and `npm run deploy:local` succeeded after the latest node restart (Hardhat local node state is ephemeral).
- **Missing ABI error:** Run `npm run compile` in `contracts/` followed by `npm run abi:sync` in `backend/`.
- **Camera permission denied on QR scanner:** Use the manual license ID / verification hash input directly on `/verify`.
