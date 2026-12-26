# TrustDrive System Architecture

TrustDrive is a university prototype modeling Ethiopian driver licensing accountability and verification across three decoupled workspaces: `frontend/` (React + TypeScript + Vite + Tailwind CSS), `backend/` (Node.js + Express 5 + TypeScript + Prisma 7 + Ethers.js 6), and `contracts/` (Solidity `0.8.39` + Hardhat 3 + OpenZeppelin `AccessControl`).

> **Prototype Disclaimer:** TrustDrive uses simulated institutional accounts and synthetic applicant data. It does not integrate with official government systems.

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
    User["Institutional Staff / Public Verifier"] --> FE["Frontend (React + Vite :5173)"]
    FE -->|"REST JSON + JWT + Idempotency-Key"| API["Express 5 API (/api/v1)"]
    API --> Auth["Auth & RBAC Middleware"]
    API --> Services["Licensing & Auth Services"]
    Services --> Prisma["Prisma 7 + PostgreSQL"]
    Services --> TxMgr["Transaction Manager (Idempotency, NonceManager, Recovery)"]
    TxMgr -->|"Role-Isolated Wallets (#1-#4)"| Chain["TrustDriveLicensing.sol (Hardhat 3 :8545)"]
    API -->|"Gasless Read (verifyLicense)"| Chain
```

---

## 2. Transaction Lifecycle

```mermaid
sequenceDiagram
    participant Client as Frontend / API Client
    participant API as Express Route & Service
    participant DB as PostgreSQL (Prisma 7)
    participant NM as NonceManager & Sender
    participant EVM as TrustDriveLicensing.sol

    Client->>API: POST /api/v1/... (Idempotency-Key)
    API->>DB: Acquire Idempotency (PENDING)
    API->>NM: Queue under role mutex
    NM->>EVM: Sign & broadcast tx (role wallet)
    NM->>DB: Update status = BROADCAST (txHash, nonce)
    EVM-->>NM: Receipt (status 1 or 0)
    NM->>DB: Update MINED -> CONFIRMED (or FAILED)
    API-->>Client: 200 CONFIRMED / 202 PENDING
```

---

## 3. Responsibility Boundaries

- **PostgreSQL (Off-Chain):** Stores citizen PII (`Applicant`), staff credentials (`User`), full exam attempt history, off-chain administrative reasons, idempotent `BlockchainTransaction` outbox, decoded `BlockchainEvent` logs, `BlockchainSyncState`, `VerificationRecord`, and `AuditLog`.
- **Smart Contract (On-Chain):** Authoritative state machine for qualification cycles, training/exam attestations, license issuance, historical lineage, `ACTIVE` / `SUSPENDED` / `REVOKED` status, and timestamp-based `EXPIRED` verification. Zero PII is stored on-chain.
