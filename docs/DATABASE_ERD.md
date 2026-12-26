# TrustDrive Database Entity-Relationship Diagram

Matches `backend/prisma/schema.prisma` (Prisma 7 + PostgreSQL).

```mermaid
erDiagram
    User ||--o{ License : "issues (issuedByUserId)"
    User ||--o{ BlockchainTransaction : "submits (submittedByUserId)"
    User ||--o{ VerificationRecord : "verifies (verifiedByUserId)"
    User ||--o{ AuditLog : "acts (actorUserId)"

    Applicant ||--o{ QualificationCycle : "undergoes"
    Applicant ||--o{ License : "holds"

    QualificationCycle ||--o| License : "produces (cycleId)"
    License ||--o{ QualificationCycle : "priorLicense (priorLicenseId)"
    License ||--o| License : "replaces (previousLicenseId)"
    License ||--o{ BlockchainTransaction : "tracks (licenseId)"
    License ||--o{ VerificationRecord : "verifiedIn"

    User {
        uuid id PK
        string email UK
        string passwordHash
        string fullName
        OperationalRole role
        string walletAddress UK
        string organizationName
        boolean isActive
    }

    Applicant {
        uuid id PK
        string onChainApplicantId UK
        string nationalIdNumber UK
        string fullName
        datetime dateOfBirth
        string phoneNumber
        string address
    }

    QualificationCycle {
        uuid id PK
        uuid applicantId FK
        int category
        int cycleNumber
        QualificationCycleType cycleType
        QualificationCycleStatus status
        uuid priorLicenseId FK
        boolean trainingCompleted
        ExamResult examResult
        string cancellationReason
    }

    License {
        uuid id PK
        string onChainLicenseId UK
        string licenseNumber UK
        uuid applicantId FK
        uuid cycleId FK
        uuid previousLicenseId FK
        int category
        LicenseStatus status
        string verificationHash UK
        datetime issuedAt
        datetime expiresAt
    }

    BlockchainTransaction {
        uuid id PK
        string idempotencyKey UK
        OperationalRole signerRole
        string signerAddress
        string action
        string txHash UK
        int nonce
        BlockchainTxStatus status
        bigint blockNumber
        uuid licenseId FK
    }

    BlockchainEvent {
        uuid id PK
        int chainId
        string contractAddress
        string txHash
        int logIndex
        bigint blockNumber
        string eventName
        json payload
    }

    BlockchainSyncState {
        uuid id PK
        int chainId
        string contractAddress
        bigint lastProcessedBlock
        string lastProcessedBlockHash
    }

    VerificationRecord {
        uuid id PK
        uuid licenseId FK
        string onChainLicenseId
        boolean isValid
        string effectiveStatus
        string verificationChannel
    }

    AuditLog {
        uuid id PK
        uuid actorUserId FK
        string action
        string entityType
        string entityId
    }
```

## Enums & Key Unique Constraints

- **Enums:** `OperationalRole`, `LicenseStatus`, `QualificationCycleType`, `QualificationCycleStatus`, `ExamResult`, `BlockchainTxStatus`.
- **Composite Unique Keys:**
  - `QualificationCycle`: `@@unique([applicantId, category, cycleNumber])`
  - `BlockchainEvent`: `@@unique([txHash, logIndex])` (prevents replay double-application)
  - `BlockchainSyncState`: `@@unique([chainId, contractAddress])`
