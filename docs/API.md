# TrustDrive Backend REST API Reference

Base URL: `http://localhost:3000` (local development). All error responses follow `{ "error": { "code": "...", "message": "..." } }`.

## 1. Health & Authentication

| Method | Path | Auth / Role | Description |
|---|---|---|---|
| `GET` | `/health` | Public | Liveness check returning `{ status: "ok", timestamp }`. |
| `POST` | `/api/v1/auth/login` | Public (Rate-limited) | Body `{ email, password }` → `{ token, user }`. |
| `GET` | `/api/v1/auth/me` | Authenticated | Returns current user DTO (no `passwordHash`). |

## 2. Applicants (Off-Chain PII)

| Method | Path | Role(s) | Description |
|---|---|---|---|
| `POST` | `/api/v1/applicants` | `LICENSING_AUTHORITY` | Creates applicant (`nationalIdNumber`, `fullName`, `dateOfBirth`, optional `phoneNumber`, `address`). |
| `GET` | `/api/v1/applicants` | `LICENSING_AUTHORITY`, `DRIVING_SCHOOL`, `EXAMINER` | Paginated search (`?page=&limit=&search=`). |
| `GET` | `/api/v1/applicants/:id` | `LICENSING_AUTHORITY`, `DRIVING_SCHOOL`, `EXAMINER` | Fetch applicant by UUID. |

## 3. Qualification Cycles

State-changing endpoints accept `Idempotency-Key` header and return `200` (confirmed) or `202` (pending).

| Method | Path | Role(s) | Description |
|---|---|---|---|
| `POST` | `/api/v1/cycles` | `LICENSING_AUTHORITY` | Start cycle (`applicantId`, `category`, `cycleType`, optional `priorLicenseId`). |
| `GET` | `/api/v1/cycles` | `LICENSING_AUTHORITY`, `DRIVING_SCHOOL`, `EXAMINER` | Paginated list (`?applicantId=&category=&status=`). |
| `GET` | `/api/v1/cycles/:id` | `LICENSING_AUTHORITY`, `DRIVING_SCHOOL`, `EXAMINER` | Fetch cycle by UUID. |
| `POST` | `/api/v1/cycles/:id/cancel` | `LICENSING_AUTHORITY` | Cancel unissued cycle (`{ reason }`, 1–256 UTF-8 bytes, non-whitespace). |
| `POST` | `/api/v1/cycles/:id/training` | `DRIVING_SCHOOL` | Record training completion on-chain & off-chain. |
| `POST` | `/api/v1/cycles/:id/exam` | `EXAMINER` | Record exam result (`{ result: "PASSED" | "FAILED" }`). |

## 4. Licenses & Status Lifecycle

| Method | Path | Role(s) | Description |
|---|---|---|---|
| `POST` | `/api/v1/licenses` | `LICENSING_AUTHORITY` | Issue license (`{ cycleId, expiresAt, licenseNumber?, metadataHash? }`). |
| `GET` | `/api/v1/licenses` | All 4 Operational Roles | Paginated list (`?applicantId=&category=&status=`). |
| `GET` | `/api/v1/licenses/:id` | All 4 Operational Roles | Fetch license by UUID (includes `verifyUrl`). |
| `POST` | `/api/v1/licenses/:id/renew` | `LICENSING_AUTHORITY` | Renew expired or issue reapplied license (`{ expiresAt, cycleId? }`). |
| `POST` | `/api/v1/licenses/:id/suspend` | `LICENSING_AUTHORITY` | Suspend active license (`{ reason? }`). |
| `POST` | `/api/v1/licenses/:id/reinstate` | `LICENSING_AUTHORITY` | Reinstate suspended unexpired license. |
| `POST` | `/api/v1/licenses/:id/revoke` | `LICENSING_AUTHORITY` | Permanently revoke license (`{ reason? }`). |

## 5. Public Verification & Transactions

| Method | Path | Auth / Role | Description |
|---|---|---|---|
| `GET` | `/api/v1/verify/:licenseId` | Public (or optional auth) | Verifies license by UUID or `0x...` `bytes32` ID; returns zero PII. |
| `GET` | `/api/v1/transactions/by-key/:idempotencyKey` | All 4 Operational Roles | Lookup transaction status by `Idempotency-Key`. |
| `GET` | `/api/v1/transactions/:id` | All 4 Operational Roles | Lookup transaction status by UUID. |
