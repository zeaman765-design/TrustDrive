# TrustDrive User Guide

## 1. Roles & Dashboards

- **Licensing Authority (`/dashboard/authority`):** Register applicants, start/cancel qualification cycles, issue initial/renewed/reapplied licenses, and manage suspensions, reinstatements, and revocations.
- **Driving School (`/dashboard/school`):** View active qualification cycles and record driving training completion (`/workflows/training`).
- **Examiner (`/dashboard/examiner`):** View trained applicants awaiting examination and submit `PASSED` or `FAILED` results (`/workflows/exams`).
- **Verifier (`/dashboard/verifier`):** Perform quick license lookups and open the QR scanner (`/verify`).
- **Administrator & Driver Views (`/dashboard/admin`, `/dashboard/driver`):** UI-only portal views accessible from the Sign In page without introducing `DEFAULT_ADMIN_ROLE` signing keys to the backend.

## 2. End-to-End Licensing Workflow

1. **Applicant Registration (`/workflows/applicants`):** Licensing Authority registers the driver (PII stored off-chain in PostgreSQL).
2. **Start Cycle (`/workflows/training`):** Licensing Authority starts an `INITIAL` qualification cycle for a category (`1`–`6`).
3. **Training Completion (`/workflows/training`):** Driving School signs in and records training completion.
4. **Examination (`/workflows/exams`):** Examiner signs in and records `FAILED` (retake allowed) or `PASSED`.
5. **Issuance (`/workflows/issue`):** Licensing Authority issues the license and opens the **Digital License & QR** card (`/license/:id`).
6. **Public Verification (`/verify/:licenseId`):** Anyone can scan the QR code or enter the license ID to verify `ACTIVE` / `EXPIRED` / `SUSPENDED` / `REVOKED` status without logging in.
