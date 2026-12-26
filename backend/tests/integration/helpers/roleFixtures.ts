import { randomBytes } from 'node:crypto';
import { createApp } from '../../../src/app.js';
import { parseEnv } from '../../../src/config/env.js';
import {
  createRequireAuth,
  createOptionalAuth,
  hashPassword,
  signToken,
} from '../../../src/middleware/auth.js';
import { createAuthService } from '../../../src/services/authService.js';
import { createLicensingService } from '../../../src/services/licensingService.js';
import type { LicensingDbClient } from '../../../src/services/types.js';
import {
  BlockchainTxStatus,
  OperationalRole,
  createInMemoryIntegrationDb,
} from './dbHarness.js';

export const TEST_JWT_SECRET =
  'trustdrive-integration-test-jwt-secret-key-min-32-chars';

export const TEST_CONTRACT_ADDRESS = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

export interface RoleFixtureAccount {
  id: string;
  email: string;
  password: string;
  fullName: string;
  role: OperationalRole;
  walletAddress: string;
  organizationName: string;
  token: string;
}

export async function seedRoleFixtures(
  db: ReturnType<typeof createInMemoryIntegrationDb>
): Promise<Record<OperationalRole, RoleFixtureAccount>> {
  const password = 'TrustDriveTestPassword!2026';
  const passwordHash = await hashPassword(password, 4);

  const specs: Array<{
    role: OperationalRole;
    email: string;
    fullName: string;
    walletAddress: string;
    organizationName: string;
  }> = [
    {
      role: OperationalRole.LICENSING_AUTHORITY,
      email: 'authority.int@trustdrive.local',
      fullName: 'Integration Authority Officer',
      walletAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
      organizationName: 'Oromia Transport Authority (Sim)',
    },
    {
      role: OperationalRole.DRIVING_SCHOOL,
      email: 'school.int@trustdrive.local',
      fullName: 'Integration School Instructor',
      walletAddress: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
      organizationName: 'Adama Driving Academy (Sim)',
    },
    {
      role: OperationalRole.EXAMINER,
      email: 'examiner.int@trustdrive.local',
      fullName: 'Integration Chief Examiner',
      walletAddress: '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
      organizationName: 'Regional Examination Board (Sim)',
    },
    {
      role: OperationalRole.VERIFIER,
      email: 'verifier.int@trustdrive.local',
      fullName: 'Integration Checkpoint Officer',
      walletAddress: '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
      organizationName: 'Traffic Verification Unit (Sim)',
    },
  ];

  const result = {} as Record<OperationalRole, RoleFixtureAccount>;

  for (const spec of specs) {
    const user = await db.user.create({
      data: {
        email: spec.email,
        passwordHash,
        fullName: spec.fullName,
        role: spec.role,
        walletAddress: spec.walletAddress,
        organizationName: spec.organizationName,
        isActive: true,
      },
    });
    const token = signToken(
      {
        userId: user.id,
        email: spec.email,
        role: spec.role,
      },
      { jwtSecret: TEST_JWT_SECRET, jwtExpiresIn: '1h' }
    );
    result[spec.role] = {
      id: user.id,
      email: spec.email,
      password,
      fullName: spec.fullName,
      role: spec.role,
      walletAddress: spec.walletAddress,
      organizationName: spec.organizationName,
      token,
    };
  }

  return result;
}

export async function createIntegrationAppContext() {
  const db = createInMemoryIntegrationDb();
  const roles = await seedRoleFixtures(db);

  const testEnv = parseEnv({
    NODE_ENV: 'test',
    PORT: '3000',
    FRONTEND_URL: 'http://localhost:5173',
    JWT_SECRET: TEST_JWT_SECRET,
    JWT_EXPIRES_IN: '1h',
    PUBLIC_VERIFY_BASE_URL: 'http://localhost:5173/verify',
    TRUSTDRIVE_CONTRACT_ADDRESS: TEST_CONTRACT_ADDRESS,
    BLOCKCHAIN_CHAIN_ID: '31337',
  });

  // Track synthetic on-chain state for verifyLicense and tx simulation
  const onChainLicenses = new Map<
    string,
    {
      status: number; // 1=ACTIVE, 2=EXPIRED, 3=SUSPENDED, 4=REVOKED
      issuedAt: bigint;
      expiresAt: bigint;
      issuer: string;
      category: number;
    }
  >();

  let nextNonce = 0;

  const sendTransaction = async (input: {
    idempotencyKey: string;
    role: OperationalRole;
    action: string;
    args?: readonly unknown[];
    requestPayload?: Record<string, unknown>;
    licenseId?: string | null;
    submittedByUserId?: string | null;
  }) => {
    const existing = await db.blockchainTransaction.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existing) {
      return { transaction: existing, deduplicated: true };
    }

    const txHash = `0x${randomBytes(32).toString('hex')}`;
    const nonce = nextNonce++;
    const signerAddress = roles[input.role].walletAddress;
    const now = new Date();

    const created = await db.blockchainTransaction.create({
      data: {
        idempotencyKey: input.idempotencyKey,
        signerRole: input.role,
        signerAddress,
        contractAddress: TEST_CONTRACT_ADDRESS,
        chainId: 31337,
        action: input.action,
        txHash,
        nonce,
        status: BlockchainTxStatus.CONFIRMED,
        requestPayload: input.requestPayload ?? null,
        blockNumber: BigInt(10 + nonce),
        blockHash: `0x${randomBytes(32).toString('hex')}`,
        gasUsed: 120000n,
        confirmations: 1,
        submittedByUserId: input.submittedByUserId ?? null,
        licenseId: input.licenseId ?? null,
        broadcastAt: now,
        minedAt: now,
        confirmedAt: now,
      },
    });

    // Mirror license status transitions into synthetic on-chain verifier map
    const payload = input.requestPayload ?? {};
    const onChainLicenseId =
      (typeof input.args?.[0] === 'string' && input.args[0].startsWith('0x')
        ? input.args[0]
        : undefined) ?? (payload.onChainLicenseId as string | undefined);
    if (onChainLicenseId) {
      if (
        input.action === 'issueLicense' ||
        input.action === 'renewLicense' ||
        input.action === 'issueReappliedLicense'
      ) {
        onChainLicenses.set(onChainLicenseId, {
          status: 1,
          issuedAt: BigInt(Math.floor(Date.now() / 1000)),
          expiresAt: BigInt(
            typeof input.args?.[2] === 'bigint' || typeof input.args?.[2] === 'number'
              ? Number(input.args[2])
              : Math.floor(new Date(String(payload.expiresAt)).getTime() / 1000)
          ),
          issuer: signerAddress,
          category: Number(input.args?.[3] ?? payload.category ?? 2),
        });
      } else if (input.action === 'suspendLicense') {
        const cur = onChainLicenses.get(onChainLicenseId);
        if (cur) cur.status = 3;
      } else if (input.action === 'reinstateLicense') {
        const cur = onChainLicenses.get(onChainLicenseId);
        if (cur) cur.status = 1;
      } else if (input.action === 'revokeLicense') {
        const cur = onChainLicenses.get(onChainLicenseId);
        if (cur) cur.status = 4;
      }
    }

    return { transaction: created, deduplicated: false };
  };

  const authService = createAuthService({
    db: db as unknown as Parameters<typeof createAuthService>[0]['db'],
    env: testEnv,
  });

  const licensingService = createLicensingService({
    db: db as unknown as LicensingDbClient,
    sendTransaction: sendTransaction as unknown as NonNullable<
      Parameters<typeof createLicensingService>[0]
    >['sendTransaction'],
    env: testEnv,
    readContract: {
      async verifyLicense(onChainLicenseId: string) {
        const lic = onChainLicenses.get(onChainLicenseId);
        if (!lic) {
          return [false, 0n, 0n, 0n, '0x0000000000000000000000000000000000000000', 0n];
        }
        return [
          lic.status === 1,
          BigInt(lic.status),
          lic.issuedAt,
          lic.expiresAt,
          lic.issuer,
          BigInt(lic.category),
        ];
      },
    },
  });

  const requireAuth = createRequireAuth(testEnv);
  const optionalAuth = createOptionalAuth(testEnv);

  const app = createApp(testEnv, {
    authService,
    licensingService,
    requireAuth,
    optionalAuth,
  });

  return {
    app,
    db,
    roles,
    onChainLicenses,
  };
}
