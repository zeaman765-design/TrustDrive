import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as ClientModule from '../generated/prisma/client.js';
import * as EnumsModule from '../generated/prisma/enums.js';

describe('Prisma schema, generated enums, models, and migration contracts', () => {
  describe('Generated enums contract', () => {
    it('exports OperationalRole with exact 4 operational roles and no DEFAULT_ADMIN_ROLE', () => {
      expect(Object.keys(EnumsModule.OperationalRole).sort()).toEqual([
        'DRIVING_SCHOOL',
        'EXAMINER',
        'LICENSING_AUTHORITY',
        'VERIFIER',
      ]);
      expect(Object.values(EnumsModule.OperationalRole).sort()).toEqual([
        'DRIVING_SCHOOL',
        'EXAMINER',
        'LICENSING_AUTHORITY',
        'VERIFIER',
      ]);
      expect('DEFAULT_ADMIN_ROLE' in EnumsModule.OperationalRole).toBe(false);
      expect(ClientModule.OperationalRole).toEqual(EnumsModule.OperationalRole);
    });

    it('exports LicenseStatus with exact 5 lifecycle states', () => {
      expect(Object.keys(EnumsModule.LicenseStatus).sort()).toEqual([
        'ACTIVE',
        'EXPIRED',
        'PENDING',
        'REVOKED',
        'SUSPENDED',
      ]);
      expect(ClientModule.LicenseStatus).toEqual(EnumsModule.LicenseStatus);
    });

    it('exports QualificationCycleType, QualificationCycleStatus, and ExamResult with exact keys', () => {
      expect(Object.keys(EnumsModule.QualificationCycleType).sort()).toEqual([
        'INITIAL',
        'REAPPLICATION',
        'RENEWAL',
      ]);
      expect(Object.keys(EnumsModule.QualificationCycleStatus).sort()).toEqual([
        'CANCELLED',
        'IN_PROGRESS',
        'ISSUED',
      ]);
      expect(Object.keys(EnumsModule.ExamResult).sort()).toEqual([
        'FAILED',
        'NOT_TAKEN',
        'PASSED',
      ]);
    });

    it('exports BlockchainTxStatus with exact 6 lifecycle stages', () => {
      expect(Object.keys(EnumsModule.BlockchainTxStatus).sort()).toEqual([
        'BROADCAST',
        'CONFIRMED',
        'DROPPED',
        'FAILED',
        'MINED',
        'PENDING',
      ]);
      expect(ClientModule.BlockchainTxStatus).toEqual(EnumsModule.BlockchainTxStatus);
    });
  });

  describe('Generated Prisma.ModelName contract', () => {
    it('includes all 9 expected normalized domain models', () => {
      expect(Object.keys(ClientModule.Prisma.ModelName).sort()).toEqual([
        'Applicant',
        'AuditLog',
        'BlockchainEvent',
        'BlockchainSyncState',
        'BlockchainTransaction',
        'License',
        'QualificationCycle',
        'User',
        'VerificationRecord',
      ]);
    });
  });

  describe('schema.prisma and Prisma 7 migration SQL sanity', () => {
    const schemaPath = fileURLToPath(new URL('../prisma/schema.prisma', import.meta.url));
    const migrationsDir = fileURLToPath(new URL('../prisma/migrations', import.meta.url));

    it('uses Prisma 7 client generator and postgresql datasource without inline url or DEFAULT_ADMIN_ROLE', () => {
      const schemaText = readFileSync(schemaPath, 'utf8');

      expect(schemaText).toContain('provider = "prisma-client"');
      expect(schemaText).toContain('output   = "../generated/prisma"');
      expect(schemaText).toContain('provider = "postgresql"');
      expect(schemaText).not.toMatch(/url\s*=\s*env\s*\(/);
      expect(schemaText).not.toContain('DEFAULT_ADMIN_ROLE');
    });

    it('contains migration_lock.toml and initial SQL migration with required tables and unique constraints', () => {
      const lockFile = join(migrationsDir, 'migration_lock.toml');
      expect(existsSync(lockFile)).toBe(true);
      const lockText = readFileSync(lockFile, 'utf8');
      expect(lockText).toContain('provider = "postgresql"');

      const migrationDirs = readdirSync(migrationsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();

      expect(migrationDirs.length).toBeGreaterThanOrEqual(1);
      const initSqlPath = join(migrationsDir, migrationDirs[0]!, 'migration.sql');
      expect(existsSync(initSqlPath)).toBe(true);

      const sql = readFileSync(initSqlPath, 'utf8');

      for (const tableName of [
        'users',
        'applicants',
        'qualification_cycles',
        'licenses',
        'blockchain_transactions',
        'blockchain_events',
        'blockchain_sync_states',
        'verification_records',
        'audit_logs',
      ]) {
        expect(sql).toContain(`CREATE TABLE "${tableName}"`);
      }

      expect(sql).toMatch(/CREATE UNIQUE INDEX .* ON "blockchain_transactions"\("idempotencyKey"\)/);
      expect(sql).toMatch(/CREATE UNIQUE INDEX .* ON "blockchain_transactions"\("txHash"\)/);
      expect(sql).toMatch(/CREATE UNIQUE INDEX .* ON "blockchain_events"\("txHash", "logIndex"\)/);
      expect(sql).toMatch(
        /CREATE UNIQUE INDEX .* ON "blockchain_sync_states"\("chainId", "contractAddress"\)/,
      );
      expect(sql).toMatch(
        /CREATE UNIQUE INDEX .* ON "qualification_cycles"\("applicantId", "category", "cycleNumber"\)/,
      );
      expect(sql).toMatch(/CREATE UNIQUE INDEX .* ON "licenses"\("onChainLicenseId"\)/);
      expect(sql).toMatch(/CREATE UNIQUE INDEX .* ON "licenses"\("verificationHash"\)/);
      expect(sql).toMatch(/CREATE UNIQUE INDEX .* ON "applicants"\("onChainApplicantId"\)/);
      expect(sql).not.toContain('DEFAULT_ADMIN_ROLE');
    });
  });
});
