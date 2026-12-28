# TrustDrive

**Blockchain-Based Driver Licensing Accountability and Verification System**

TrustDrive is a prototype that aims to strengthen transparency, accountability, and independent verification in the driver licensing process. It is motivated by road-safety concerns in Oromia, Ethiopia, with a long-term goal of supporting a more accountable licensing process that could be expanded nationally.

TrustDrive does not itself prevent accidents or replace practical driver training, road enforcement, or government licensing systems. Instead, it demonstrates how important licensing activities can be recorded and verified more transparently.

## Problem

A trustworthy licensing process depends on reliable records and clear accountability across driving schools, examiners, and licensing authorities. When records are difficult to trace or independently verify, it becomes harder to establish whether the required steps were completed and whether a license is authentic and active.

## Proposed Solution

TrustDrive connects the key participants in a role-based workflow. It stores application and operational data in PostgreSQL, while selected important licensing actions are recorded by a Solidity smart contract on the Ethereum Sepolia test network. A public QR verification flow allows someone to check a license's authenticity and current status without signing in.

## Main Features

- **Driving school management:** records completion of required driver training.
- **Driver examination management:** allows an authorized examiner to record a pass or fail result.
- **License issuance authorization:** allows the licensing authority to review qualification records and issue a license when the required workflow is complete.
- **Blockchain-backed records:** records selected important licensing operations through a smart contract.
- **QR-based public verification:** lets the public check a license's authenticity and status without accessing private account information.
- **Role-based access:** separates the responsibilities of driving schools, examiners, licensing authorities, and verifiers.

## How It Works

1. The licensing authority registers an applicant and starts a qualification cycle.
2. The driving school records that the applicant has completed training.
3. The examiner records the examination outcome.
4. The licensing authority reviews the completed qualification cycle and authorizes license issuance when the requirements are met.
5. The system records the relevant issuance operation on the Sepolia blockchain and creates a QR-verifiable license.
6. A verifier scans the QR code or opens the public verification page to check the license status.

## System Architecture

- **Frontend:** React and TypeScript provide the role-based user interfaces and public verification experience.
- **Backend:** Node.js and Express coordinate authentication, workflow rules, database operations, and blockchain interactions.
- **Database:** PostgreSQL stores application and operational records.
- **Smart contract:** Solidity defines on-chain permissions and records selected licensing operations.
- **Blockchain integration:** Ethers.js connects the backend to the Ethereum network.
- **Contract development and testing:** Hardhat is used for smart contract development and testing.

The database supports normal application queries and workflow management. The blockchain is used for selected records where tamper-resistant history and independent verification are valuable; it is not used as a replacement for the application database.

## Technology Stack

| Area | Technologies |
|---|---|
| Frontend | React, TypeScript, Vite |
| Backend | Node.js, Express, TypeScript |
| Database | PostgreSQL, Prisma ORM |
| Smart contract | Solidity |
| Blockchain tools | Hardhat, Ethers.js |
| Deployment | Vercel, Render, Neon PostgreSQL |
| Blockchain network | Ethereum Sepolia testnet |

## Live Demo

- **Application:** https://trust-drive-git-main-zeaman2.vercel.app/
- **Backend health check:** https://trustdrive-gmu3.onrender.com/health
- **Smart contract on Sepolia Etherscan:** https://sepolia.etherscan.io/address/0x3BF75ecB8E43810062BD4b3E7Ce20c063F332462#code
- **Contract address:** `0x3BF75ecB8E43810062BD4b3E7Ce20c063F332462`
- **Network:** Ethereum Sepolia (chain ID `11155111`)

## Demonstrated Prototype Workflow

The prototype has completed an end-to-end demonstration on Sepolia:

- Applicant registration
- Training completion recorded by a driving school
- Examination pass recorded by an examiner
- License issuance authorized by the licensing authority
- Issuance transaction confirmed on Sepolia
- Public QR verification returned a valid, active license

The demonstration uses test data and a test network. It is evidence of the prototype workflow, not evidence of a live government licensing deployment.

## Current Scope and Limitations

- This is an academic prototype and demonstration, not a production government service.
- Ethereum Sepolia is a test network; the contract is not deployed on Ethereum mainnet.
- The demonstration uses simulated applicant data.
- There is no live integration with Ethiopian government systems, Fayda, or official licensing databases.
- Blockchain can make submitted records harder to alter, but it cannot independently prove that real-world training or an examination was honest or correctly performed.
- The current demonstrated end-to-end path focuses on initial license issuance and public verification. Additional lifecycle scenarios and production security reviews are still required.
- Driver and administrator interfaces include demonstration-only functionality.

## Future Improvements

- Evaluate the workflow with relevant licensing stakeholders and driving schools.
- Explore secure integration with authorized national identity and licensing systems, subject to approval.
- Extend and test renewal, suspension, revocation, failed examination, and appeal workflows.
- Strengthen privacy, access control, auditability, and operational security.
- Conduct usability and security testing before any real-world deployment.
- Evaluate whether better licensing accountability can contribute to broader road-safety efforts in Oromia and, eventually, across Ethiopia.

## Project Status

**Working prototype with a demonstrated initial license issuance and public QR verification workflow on Ethereum Sepolia.**

## Author

**Amanuel Abebaw Mengistu**

GitHub: https://github.com/zeaman765-design
