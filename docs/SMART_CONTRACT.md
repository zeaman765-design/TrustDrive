# TrustDrive Smart Contract Reference

Contract: `contracts/contracts/TrustDriveLicensing.sol` (`pragma solidity ^0.8.39`, OpenZeppelin `AccessControl`).

## 1. Roles

| Role Constant | Assigned To (Local Ignition) | Permissions |
|---|---|---|
| `DEFAULT_ADMIN_ROLE` | Account `#0` (Deployer) | Grants/revokes institutional roles only. **Excluded** from backend runtime signers. |
| `LICENSING_AUTHORITY_ROLE` | Account `#1` | `startInitialCycle`, `startRenewalCycle`, `startReapplicationCycle`, `cancelQualificationCycle`, `issueLicense`, `renewLicense`, `issueReappliedLicense`, `suspendLicense`, `reinstateLicense`, `revokeLicense`. |
| `DRIVING_SCHOOL_ROLE` | Account `#2` | `recordTrainingCompletion(applicantId, category)`. |
| `EXAMINER_ROLE` | Account `#3` | `recordExamResult(applicantId, category, ExamStatus)`. |
| `VERIFIER_ROLE` | Account `#4` | `logVerification(licenseId)` (optional on-chain audit log). |

## 2. Core Workflow & Business Rules

1. **Qualification Cycles:** Every application requires an explicit cycle (`INITIAL`, `RENEWAL`, or `REAPPLICATION`) started by `LICENSING_AUTHORITY_ROLE`. Categories are `1..6`.
2. **Training & Exam:** Driving school records training completion; Examiner records `FAILED` (retakes allowed) or `PASSED` (immutable).
3. **Issuance & Lineage:** `issueLicense`, `renewLicense`, and `issueReappliedLicense` enforce unique `bytes32` `licenseId`, future `expiresAt`, and link `previousLicenseId`.
4. **Status Lifecycle:** `suspendLicense` (`ACTIVE -> SUSPENDED`), `reinstateLicense` (`SUSPENDED -> ACTIVE` if unexpired), `revokeLicense` (permanent `REVOKED`).
5. **Public Verification:** `verifyLicense(bytes32 licenseId)` is an `external view` call (zero gas, no PII) returning `(isValid, effectiveStatus, issuedAt, expiresAt, issuer, category)`.

## 3. ABI Synchronization to Backend

After compiling in `contracts/` (`npm run compile`), sync the ABI to `backend/` by running:

```powershell
cd backend
npm run abi:sync
```

This runs `backend/scripts/sync-abi.ts`, validates `contracts/artifacts/contracts/TrustDriveLicensing.sol/TrustDriveLicensing.json`, and emits `backend/src/blockchain/abi/TrustDriveLicensing.json` and `TrustDriveLicensing.ts`.
