# TrustDrive Smart Contracts (`contracts/`)

## 1. Project Overview

TrustDrive is a university prototype for a blockchain-based driver licensing accountability and verification system modeled on Ethiopian driver licensing workflows. This workspace contains the Solidity smart contract layer, Hardhat 3 configuration, Ignition deployment module, and automated test suite.

The core contract, `contracts/TrustDriveLicensing.sol`, models:

- **Qualification cycles**: Explicitly authorized `INITIAL`, `RENEWAL`, and `REAPPLICATION` cycles per `(applicantId, category)` (categories `1` through `6`), including cycle cancellation (`cancelQualificationCycle`) for stuck or erroneous unissued cycles.
- **Training and examination accountability**: Role-restricted recording of driving school completion (`recordTrainingCompletion`) and examiner `PASSED`/`FAILED` outcomes (`recordExamResult`).
- **License issuance and historical lineage**: Separate issuance paths for initial (`issueLicense`), renewed (`renewLicense`), and reapplied (`issueReappliedLicense`) licenses, preserving full chronological history (`getLicenseHistory`, `getPreviousLicenseId`, `getLatestLicenseId`).
- **Status lifecycle management**: Suspension (`suspendLicense`), reinstatement (`reinstateLicense`), and permanent revocation (`revokeLicense`).
- **Public read-only verification**: Gas-free RPC verification via `verifyLicense(bytes32 licenseId)` (computing `EffectiveStatus` including timestamp-based expiration) and optional checkpoint audit logging via `logVerification(bytes32 licenseId)`.

> **Important:** This package is configured for a **local prototype deployment** only (`http://127.0.0.1:8545`, chain ID `31337`). No contract deployment has been persisted to any network by default; you must run the local node and Ignition deployment commands yourself.

---

## 2. Technology Stack

| Component | Version / Package |
|---|---|
| Smart contract language | Solidity `0.8.39` |
| Development & task runner | Hardhat `3.25.x` (`hardhat`) |
| Deployment system | Hardhat Ignition (`@nomicfoundation/hardhat-ignition` `3.1.x`) |
| Ethereum client library | Ethers.js `6.x` (`ethers`, `@nomicfoundation/hardhat-ethers`) |
| Access control library | OpenZeppelin Contracts `5.x` (`@openzeppelin/contracts` `AccessControl`) |
| Language & type checking | TypeScript (`~6.0.3`, `verbatimModuleSyntax: true`) |
| TypeScript integration tests | Mocha + Chai (`@nomicfoundation/hardhat-toolbox-mocha-ethers`) |
| Solidity unit tests | Foundry-compatible `forge-std` (`v1.17.0`) via Hardhat 3 Solidity test runner |

---

## 3. Local Environment Prerequisites

- **Node.js and npm**: Installed locally (Node.js LTS compatible with ES2023 and `@types/node` v22).
- **Working directory**: Run all commands below from inside the `contracts/` directory:
  ```shell
  cd contracts
  ```
- **Dependencies**: All required dependencies are already declared in `contracts/package.json`. On a fresh checkout where `node_modules/` does not yet exist, install the pinned packages with `npm ci` (or `npm install`) without upgrading or modifying versions.
- **No external credentials required**: Local compilation, testing, and deployment to the local Hardhat node require **no** Sepolia RPC URLs, **no** external private keys, and **no** real government API credentials.

---

## 4. Compilation and Testing Commands

All commands below must be executed from `contracts/`:

| Command | Equivalent Hardhat CLI | Purpose |
|---|---|---|
| `npm run compile` | `npx hardhat compile` | Compiles Solidity contracts (`0.8.39`), outputs artifacts under `contracts/artifacts/`, and generates TypeChain bindings under `contracts/types/ethers-contracts/`. |
| `npx tsc --noEmit` | — | Typechecks TypeScript sources, Ignition modules, and Mocha tests against the generated TypeChain types (run after `npm run compile`). |
| `npm test` | `npx hardhat test` | Runs the complete test suite (both Solidity `forge-std` tests and Mocha/Ethers integration tests). |
| `npm run test:solidity` | `npx hardhat test solidity` | Runs only the Solidity test suite. |
| `npm run test:mocha` | `npx hardhat test mocha` | Runs only the Mocha/Ethers TypeScript test suite. |

Recommended verification sequence before starting a local deployment:

```shell
npm run compile
npx tsc --noEmit
npm test
```

---

## 5. Starting a Local Blockchain

Start a standalone local Hardhat JSON-RPC node from `contracts/`:

```shell
npm run node
```

Equivalent command:

```shell
npx hardhat node
```

- **RPC URL**: `http://127.0.0.1:8545`
- **Chain ID**: `31337`
- **Accounts**: Generates 20 deterministic, pre-funded local test accounts (`#0` through `#19`) for development use only.
- **Keep running**: Leave this terminal open while deploying contracts, running verification queries, or connecting local services. State exists only in memory for the lifetime of the node process.

---

## 6. Deploying `TrustDriveLicensing` with Ignition

In a second terminal inside `contracts/`, deploy `TrustDriveLicensing` to the running local node (`localhost` network configured in `contracts/hardhat.config.ts`):

```shell
npm run deploy:local
```

Equivalent command:

```shell
npx hardhat ignition deploy --network localhost ignition/modules/TrustDriveLicensing.ts
```

### How `TrustDriveLicensingModule` Works

- **Module ID**: `TrustDriveLicensingModule` (`contracts/ignition/modules/TrustDriveLicensing.ts`).
- **Constructor arguments**: `TrustDriveLicensing` takes **zero** constructor arguments (`constructor()` only grants `DEFAULT_ADMIN_ROLE` to `msg.sender`).
- **Deployer account**: Account `#0` deploys the contract and therefore holds `DEFAULT_ADMIN_ROLE`.
- **Automatic local role setup**: Because the constructor does not grant operational roles, the Ignition module reads the four role `bytes32` constants from the deployed contract and calls `grantRole` from Account `#0` to assign:
  - `LICENSING_AUTHORITY_ROLE` -> `licensingAuthorityAccount` (defaults to Account `#1`)
  - `DRIVING_SCHOOL_ROLE` -> `drivingSchoolAccount` (defaults to Account `#2`)
  - `EXAMINER_ROLE` -> `examinerAccount` (defaults to Account `#3`)
  - `VERIFIER_ROLE` -> `verifierAccount` (defaults to Account `#4`)

### Optional Parameter Overrides

You can override any of the four operational recipient addresses by passing an Ignition parameters JSON file:

```shell
npx hardhat ignition deploy --network localhost ignition/modules/TrustDriveLicensing.ts --parameters ./params.json
```

Example `params.json` structure (replace placeholders with local test account addresses):

```json
{
  "TrustDriveLicensingModule": {
    "licensingAuthorityAccount": "<LOCAL_ACCOUNT_1>",
    "drivingSchoolAccount": "<LOCAL_ACCOUNT_2>",
    "examinerAccount": "<LOCAL_ACCOUNT_3>",
    "verifierAccount": "<LOCAL_ACCOUNT_4>"
  }
}
```

### Deployment Output and Redeploying

- After a successful run against chain ID `31337`, Ignition writes the deployed address record to:
  `contracts/ignition/deployments/chain-31337/deployed_addresses.json`
  under the key `"TrustDriveLicensingModule#TrustDriveLicensing"`.
- No deployment address is pre-populated here because local addresses depend on the active deployment session.
- If you restart `npm run node` (which wipes in-memory chain state) and want Ignition to deploy cleanly again on chain `31337`, pass `--reset` or remove the stale `contracts/ignition/deployments/chain-31337/` journal directory before running `npm run deploy:local`.

---

## 7. Role Assignment and Role Verification

### Contract Roles

`TrustDriveLicensing` inherits OpenZeppelin `AccessControl` (`_setRoleAdmin` is not overridden, so `getRoleAdmin(role)` equals `DEFAULT_ADMIN_ROLE` for every operational role):

| Role Constant | Solidity Value | Default Local Account | Primary On-Chain Responsibilities |
|---|---|---|---|
| `DEFAULT_ADMIN_ROLE` | `bytes32(0)` | Account `#0` | Role governance (`grantRole`, `revokeRole`). Assigned in `constructor()` to deployer. |
| `LICENSING_AUTHORITY_ROLE` | `keccak256("LICENSING_AUTHORITY_ROLE")` | Account `#1` | `startInitialCycle`, `startRenewalCycle`, `startReapplicationCycle`, `cancelQualificationCycle`, `issueLicense`, `renewLicense`, `issueReappliedLicense`, `suspendLicense`, `reinstateLicense`, `revokeLicense`. |
| `DRIVING_SCHOOL_ROLE` | `keccak256("DRIVING_SCHOOL_ROLE")` | Account `#2` | `recordTrainingCompletion`. |
| `EXAMINER_ROLE` | `keccak256("EXAMINER_ROLE")` | Account `#3` | `recordExamResult`. |
| `VERIFIER_ROLE` | `keccak256("VERIFIER_ROLE")` | Account `#4` | `logVerification` (note: `verifyLicense` is public read-only and requires no role). |

### Verifying Roles via Hardhat 3 Console

> **Hardhat `3.25.0` Console Caveat:** `npx hardhat console --network localhost` exposes `network`, `hre`, `config`, and `tasks`, and does **not** inject a global `ethers` variable. Initialize `ethers` inside the console using `const { ethers } = await network.create()`. Do **not** use the deprecated `network.connect()` helper.

Inside `npx hardhat console --network localhost` (replace `<DEPLOYED_CONTRACT_ADDRESS>` with the value recorded in `contracts/ignition/deployments/chain-31337/deployed_addresses.json`):

```js
const { ethers } = await network.create();
const signers = await ethers.getSigners();
const licensing = await ethers.getContractAt("TrustDriveLicensing", "<DEPLOYED_CONTRACT_ADDRESS>");

const DEFAULT_ADMIN_ROLE = await licensing.DEFAULT_ADMIN_ROLE();
const LICENSING_AUTHORITY_ROLE = await licensing.LICENSING_AUTHORITY_ROLE();
const DRIVING_SCHOOL_ROLE = await licensing.DRIVING_SCHOOL_ROLE();
const EXAMINER_ROLE = await licensing.EXAMINER_ROLE();
const VERIFIER_ROLE = await licensing.VERIFIER_ROLE();

console.log("Admin (#0):", await licensing.hasRole(DEFAULT_ADMIN_ROLE, signers[0].address));
console.log("Authority (#1):", await licensing.hasRole(LICENSING_AUTHORITY_ROLE, signers[1].address));
console.log("School (#2):", await licensing.hasRole(DRIVING_SCHOOL_ROLE, signers[2].address));
console.log("Examiner (#3):", await licensing.hasRole(EXAMINER_ROLE, signers[3].address));
console.log("Verifier (#4):", await licensing.hasRole(VERIFIER_ROLE, signers[4].address));

// Confirm role admin for operational roles equals DEFAULT_ADMIN_ROLE
console.log(
  "Authority role admin is DEFAULT_ADMIN_ROLE:",
  (await licensing.getRoleAdmin(LICENSING_AUTHORITY_ROLE)) === DEFAULT_ADMIN_ROLE
);
```

You can also perform read-only checks from a standalone Node.js script using Ethers v6 without the Hardhat console:

```js
import { ethers } from "ethers";
const provider = new ethers.JsonRpcProvider("http://127.0.0.1:8545");
```

### Managing Roles as Admin

Account `#0` (`DEFAULT_ADMIN_ROLE`) can grant or revoke any operational role on the deployed contract:

```js
// Grant a role to another local address
await (await licensing.connect(signers[0]).grantRole(VERIFIER_ROLE, signers[5].address)).wait();

// Revoke a role
await (await licensing.connect(signers[0]).revokeRole(VERIFIER_ROLE, signers[5].address)).wait();
```

---

## 8. Contract Address and ABI Handoff to Backend / Frontend

After running `npm run compile` and `npm run deploy:local`, provide the following generated files and values to off-chain consumers:

1. **Deployed contract address**:
   Read `"TrustDriveLicensingModule#TrustDriveLicensing"` from:
   `contracts/ignition/deployments/chain-31337/deployed_addresses.json`
2. **Contract ABI**:
   - Standard Hardhat artifact (`abi` array):
     `contracts/artifacts/contracts/TrustDriveLicensing.sol/TrustDriveLicensing.json`
   - Ignition deployment artifact (also includes `abi`):
     `contracts/ignition/deployments/chain-31337/artifacts/TrustDriveLicensingModule#TrustDriveLicensing.json`
3. **TypeScript contract bindings (TypeChain)**:
   `contracts/types/ethers-contracts/TrustDriveLicensing.ts`
4. **Local network connection details**:
   - RPC URL: `http://127.0.0.1:8545`
   - Chain ID: `31337`

### Current `backend/` and `frontend/` Integration State

- `backend/.env.example` currently defines only `DATABASE_URL`, `PORT`, and `FRONTEND_URL` (no blockchain RPC or contract address variables are wired yet).
- `frontend/` does not yet define contract address or RPC environment variables.
- When integrating the backend or frontend in a later milestone, pass the local RPC URL (`http://127.0.0.1:8545`), chain ID (`31337`), the deployed contract address from `deployed_addresses.json`, and the compiled ABI from `contracts/artifacts/contracts/TrustDriveLicensing.sol/TrustDriveLicensing.json`.

---

## 9. Local Test Account Guidance

When using the default Ignition parameters on the local Hardhat node, duties are separated across five distinct accounts:

| Local Account | Role Assigned | Intended Duty |
|---|---|---|
| Account `#0` | `DEFAULT_ADMIN_ROLE` | Deployer and role administrator only (keep separate from operational signers in tests/demos). |
| Account `#1` | `LICENSING_AUTHORITY_ROLE` | Cycle management, license issuance, suspension, reinstatement, and revocation. |
| Account `#2` | `DRIVING_SCHOOL_ROLE` | Recording driving training completion. |
| Account `#3` | `EXAMINER_ROLE` | Recording examination `PASSED` / `FAILED` results. |
| Account `#4` | `VERIFIER_ROLE` | Logging checkpoint verification checks (`logVerification`). |

**Key-hygiene rules:**

- **Never commit private keys** or local `.env` files to version control.
- **Never use Hardhat's default test accounts or mnemonic on any public testnet or mainnet**, and never send real funds to them—their keys are publicly known.
- Keep environment variables containing credentials in local, gitignored `.env` files or use `npx hardhat keystore` for non-local workflows.

---

## 10. Prototype and Simulated-Data Disclaimer

- **Academic prototype only**: TrustDrive is a university prototype built exclusively with simulated data. It is not affiliated with, endorsed by, or connected to any real government transport or driver licensing authority, and it must not be used to process real citizen records or real licensing decisions.
- **Pseudonymous identifier generation**: `applicantId` and `licenseId` are `bytes32` pseudonymous identifiers and must be generated off-chain using a cryptographically secure random number generator (e.g., Node.js `crypto.randomBytes(32)` — **never** `Math.random()`).
- **No PII hashes on-chain**: Never derive `applicantId` or `licenseId` deterministically from personal data (such as `keccak256(nationalId)`), as low-entropy identifiers like national IDs or phone numbers are vulnerable to dictionary and preimage correlation attacks.
- **No PII in text fields**: Never include names, national ID numbers, or other personally identifiable information in the `cancelQualificationCycle` `reason` string.

---

## 11. Security Limitations

- **Ephemeral local network**: `npx hardhat node` runs an in-memory local chain with publicly known default accounts and keys. It provides no persistence across restarts and no cryptographic confidentiality.
- **Public visibility of on-chain state and events**: Solidity `private` state visibility restricts contract-level inheritance and external calls only; all storage slots, calldata, and emitted events (including `CycleCancelled`'s free-text `reason`) are publicly readable on any EVM node.
- **Single-EOA admin governance**: `DEFAULT_ADMIN_ROLE` is held by a single EOA (Account `#0`) for prototype simplicity. A production-grade deployment would require multi-signature or timelock governance, hardware-backed key management, and formal key-rotation procedures.
- **Off-chain PII database trust boundary**: Real-world mappings between citizen identities and pseudonymous `applicantId`/`licenseId` values reside in the off-chain backend database; overall privacy depends on securing that database, access controls, and backups.
- **Unaudited prototype**: `TrustDriveLicensing.sol` has not undergone an external security audit and is intended solely for local academic demonstration and verification.
