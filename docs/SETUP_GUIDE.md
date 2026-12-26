# TrustDrive Local Setup Guide

## Prerequisites

- **Node.js** `>= 22.0.0` (verified on `v24.21.0`) and **npm**
- **PostgreSQL** (local instance on `localhost:5432`)

## 1. Smart Contracts (`contracts/`)

```powershell
cd contracts
npm install
npm run compile
npm test
```

Start a local Hardhat node and deploy `TrustDriveLicensing`:

```powershell
# Terminal 1
npm run node

# Terminal 2
npm run deploy:local
```

## 2. Backend (`backend/`)

```powershell
cd backend
npm install
Copy-Item .env.example .env
# Edit .env with your local DATABASE_URL, JWT_SECRET, and local Hardhat test keys
npm run prisma:generate
npm run db:migrate
npm run db:seed
npm run abi:sync
npm test
npm run dev
```

## 3. Frontend (`frontend/`)

```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
```

Open `http://localhost:5173/verify` for public verification or `http://localhost:5173/login` for institutional sign-in.

## Documentation Index

- [Architecture](ARCHITECTURE.md)
- [Database ERD](DATABASE_ERD.md)
- [Smart Contract](SMART_CONTRACT.md)
- [API Reference](API.md)
- [User Guide](USER_GUIDE.md)
- [Security Audit](SECURITY_AUDIT.md)
- [Demo Runbook](DEMO_RUNBOOK.md)
- [Presentation Outline](PRESENTATION.md)
