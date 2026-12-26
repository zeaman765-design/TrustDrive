import { getAddress, isAddress } from 'ethers';
import { LicenseStatus } from '../../generated/prisma/enums.js';
import type { BlockchainEventRecord } from './types.js';
import type { ParsedTrustDriveEvent } from './eventProcessor.js';

export interface LicenseProjectionRecord {
  id: string;
  onChainLicenseId: string;
  status: LicenseStatus;
  issuedAt: Date | null;
  expiresAt: Date;
  issuerAddress: string | null;
  suspendedAt: Date | null;
  revokedAt: Date | null;
}

export interface LicenseProjectionDbClient {
  license: {
    findUnique(args: {
      where: { id?: string; onChainLicenseId?: string };
    }): Promise<LicenseProjectionRecord | null>;
    update(args: {
      where: { id: string };
      data: {
        status?: LicenseStatus;
        issuedAt?: Date | null;
        expiresAt?: Date;
        issuerAddress?: string | null;
        suspendedAt?: Date | null;
        revokedAt?: Date | null;
      };
    }): Promise<LicenseProjectionRecord>;
  };
}

export type LicenseEventProjectionOutcome =
  | 'applied'
  | 'skipped_duplicate_or_noop'
  | 'skipped_stale_or_terminal'
  | 'unknown_license'
  | 'ignored_event';

export interface LicenseEventProjectionResult {
  outcome: LicenseEventProjectionOutcome;
  eventName: string;
  onChainLicenseId?: string;
  licenseId?: string;
  previousStatus?: LicenseStatus;
  newStatus?: LicenseStatus;
  reason?: string;
}

const BYTES32_HEX_REGEX = /^0x[0-9a-fA-F]{64}$/;

// Matches TrustDriveLicensing.sol enum LicenseStatus { NONE, ACTIVE, SUSPENDED, REVOKED }
const ON_CHAIN_STATUS_MAP: Readonly<Record<number, LicenseStatus>> = {
  1: LicenseStatus.ACTIVE,
  2: LicenseStatus.SUSPENDED,
  3: LicenseStatus.REVOKED,
};

function parseUnixTimestampToDate(value: unknown, fieldName: string): Date {
  let seconds: number;
  if (typeof value === 'bigint') {
    seconds = Number(value);
  } else if (typeof value === 'number') {
    seconds = value;
  } else if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    seconds = Number(value.trim());
  } else {
    throw new Error(`Invalid timestamp for ${fieldName}`);
  }

  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new Error(`Invalid non-negative timestamp for ${fieldName}`);
  }

  return new Date(seconds * 1000);
}

function parseSmallInt(value: unknown, fieldName: string): number {
  let num: number;
  if (typeof value === 'bigint') {
    num = Number(value);
  } else if (typeof value === 'number') {
    num = value;
  } else if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    num = Number(value.trim());
  } else {
    throw new Error(`Invalid integer for ${fieldName}`);
  }

  if (!Number.isSafeInteger(num)) {
    throw new Error(`Unsafe integer for ${fieldName}`);
  }

  return num;
}

function extractEventArgs(
  source: Pick<ParsedTrustDriveEvent, 'eventName' | 'args'> | Pick<BlockchainEventRecord, 'eventName' | 'payload'>
): Record<string, unknown> {
  if ('args' in source && source.args && typeof source.args === 'object') {
    return source.args;
  }

  if ('payload' in source && source.payload && typeof source.payload === 'object' && !Array.isArray(source.payload)) {
    const payloadObj = source.payload as Record<string, unknown>;
    if (payloadObj.args && typeof payloadObj.args === 'object' && !Array.isArray(payloadObj.args)) {
      return payloadObj.args as Record<string, unknown>;
    }
    return payloadObj;
  }

  return {};
}

async function findLicenseByOnChainId(
  db: LicenseProjectionDbClient,
  rawLicenseId: string
): Promise<{ normalizedId: string; record: LicenseProjectionRecord | null }> {
  const trimmed = rawLicenseId.trim();
  const normalizedId = trimmed.toLowerCase();

  let record = await db.license.findUnique({
    where: { onChainLicenseId: normalizedId },
  });

  if (!record && trimmed !== normalizedId) {
    record = await db.license.findUnique({
      where: { onChainLicenseId: trimmed },
    });
  }

  return { normalizedId, record };
}

export async function projectLicenseEvent(
  db: LicenseProjectionDbClient,
  source: Pick<ParsedTrustDriveEvent, 'eventName' | 'args'> | Pick<BlockchainEventRecord, 'eventName' | 'payload'>
): Promise<LicenseEventProjectionResult> {
  const eventName = source.eventName;

  if (eventName !== 'LicenseIssued' && eventName !== 'LicenseStatusChanged') {
    return {
      outcome: 'ignored_event',
      eventName,
      reason: 'Event does not mutate License projection',
    };
  }

  const args = extractEventArgs(source);
  const rawLicenseId = args.licenseId;
  if (typeof rawLicenseId !== 'string' || !BYTES32_HEX_REGEX.test(rawLicenseId.trim())) {
    return {
      outcome: 'ignored_event',
      eventName,
      reason: 'Missing or invalid bytes32 licenseId in event payload',
    };
  }

  const { normalizedId, record: existing } = await findLicenseByOnChainId(db, rawLicenseId);
  if (!existing) {
    return {
      outcome: 'unknown_license',
      eventName,
      onChainLicenseId: normalizedId,
      reason: 'No matching PostgreSQL license record found for onChainLicenseId',
    };
  }

  if (eventName === 'LicenseIssued') {
    let issuedAt: Date;
    let expiresAt: Date;
    try {
      issuedAt = parseUnixTimestampToDate(args.issuedAt, 'issuedAt');
      expiresAt = parseUnixTimestampToDate(args.expiresAt, 'expiresAt');
    } catch (error) {
      return {
        outcome: 'ignored_event',
        eventName,
        onChainLicenseId: normalizedId,
        licenseId: existing.id,
        reason: error instanceof Error ? error.message : 'Invalid LicenseIssued timestamp',
      };
    }
    const rawIssuer = typeof args.issuer === 'string' && isAddress(args.issuer.trim())
      ? getAddress(args.issuer.trim())
      : existing.issuerAddress;

    if (
      existing.status === LicenseStatus.REVOKED ||
      existing.status === LicenseStatus.SUSPENDED ||
      existing.status === LicenseStatus.EXPIRED
    ) {
      return {
        outcome: 'skipped_stale_or_terminal',
        eventName,
        onChainLicenseId: normalizedId,
        licenseId: existing.id,
        previousStatus: existing.status,
        newStatus: existing.status,
        reason: `Refusing to overwrite ${existing.status} license with LicenseIssued replay`,
      };
    }

    const alreadySynced =
      existing.status === LicenseStatus.ACTIVE &&
      existing.issuedAt !== null &&
      existing.issuedAt.getTime() === issuedAt.getTime() &&
      existing.expiresAt.getTime() === expiresAt.getTime();

    if (alreadySynced) {
      return {
        outcome: 'skipped_duplicate_or_noop',
        eventName,
        onChainLicenseId: normalizedId,
        licenseId: existing.id,
        previousStatus: existing.status,
        newStatus: existing.status,
        reason: 'License already reflects LicenseIssued state',
      };
    }

    const updated = await db.license.update({
      where: { id: existing.id },
      data: {
        status: LicenseStatus.ACTIVE,
        issuedAt,
        expiresAt,
        issuerAddress: rawIssuer,
      },
    });

    return {
      outcome: 'applied',
      eventName,
      onChainLicenseId: normalizedId,
      licenseId: updated.id,
      previousStatus: existing.status,
      newStatus: updated.status,
    };
  }

  // LicenseStatusChanged
  let newStatusCode: number;
  let updatedAt: Date;
  try {
    newStatusCode = parseSmallInt(args.newStatus, 'newStatus');
    updatedAt = parseUnixTimestampToDate(args.updatedAt, 'updatedAt');
  } catch (error) {
    return {
      outcome: 'ignored_event',
      eventName,
      onChainLicenseId: normalizedId,
      licenseId: existing.id,
      reason: error instanceof Error ? error.message : 'Invalid LicenseStatusChanged payload',
    };
  }
  const mappedNewStatus = ON_CHAIN_STATUS_MAP[newStatusCode];
  if (!mappedNewStatus) {
    return {
      outcome: 'ignored_event',
      eventName,
      onChainLicenseId: normalizedId,
      licenseId: existing.id,
      reason: `Unsupported on-chain LicenseStatus code ${newStatusCode}`,
    };
  }

  if (existing.status === LicenseStatus.REVOKED) {
    return {
      outcome: 'skipped_stale_or_terminal',
      eventName,
      onChainLicenseId: normalizedId,
      licenseId: existing.id,
      previousStatus: existing.status,
      newStatus: existing.status,
      reason: 'REVOKED license is terminal and cannot be modified',
    };
  }

  if (existing.status === mappedNewStatus) {
    return {
      outcome: 'skipped_duplicate_or_noop',
      eventName,
      onChainLicenseId: normalizedId,
      licenseId: existing.id,
      previousStatus: existing.status,
      newStatus: existing.status,
      reason: `License is already in ${mappedNewStatus} status`,
    };
  }

  if (mappedNewStatus === LicenseStatus.ACTIVE) {
    if (existing.status !== LicenseStatus.SUSPENDED && existing.status !== LicenseStatus.PENDING) {
      return {
        outcome: 'skipped_stale_or_terminal',
        eventName,
        onChainLicenseId: normalizedId,
        licenseId: existing.id,
        previousStatus: existing.status,
        newStatus: existing.status,
        reason: `Cannot transition ${existing.status} license to ACTIVE`,
      };
    }

    const updated = await db.license.update({
      where: { id: existing.id },
      data: {
        status: LicenseStatus.ACTIVE,
        suspendedAt: null,
      },
    });

    return {
      outcome: 'applied',
      eventName,
      onChainLicenseId: normalizedId,
      licenseId: updated.id,
      previousStatus: existing.status,
      newStatus: updated.status,
    };
  }

  if (mappedNewStatus === LicenseStatus.SUSPENDED) {
    if (existing.status !== LicenseStatus.ACTIVE && existing.status !== LicenseStatus.PENDING) {
      return {
        outcome: 'skipped_stale_or_terminal',
        eventName,
        onChainLicenseId: normalizedId,
        licenseId: existing.id,
        previousStatus: existing.status,
        newStatus: existing.status,
        reason: `Cannot suspend license in ${existing.status} status`,
      };
    }

    const updated = await db.license.update({
      where: { id: existing.id },
      data: {
        status: LicenseStatus.SUSPENDED,
        suspendedAt: updatedAt,
      },
    });

    return {
      outcome: 'applied',
      eventName,
      onChainLicenseId: normalizedId,
      licenseId: updated.id,
      previousStatus: existing.status,
      newStatus: updated.status,
    };
  }

  // mappedNewStatus === LicenseStatus.REVOKED
  const updated = await db.license.update({
    where: { id: existing.id },
    data: {
      status: LicenseStatus.REVOKED,
      revokedAt: updatedAt,
    },
  });

  return {
    outcome: 'applied',
    eventName,
    onChainLicenseId: normalizedId,
    licenseId: updated.id,
    previousStatus: existing.status,
    newStatus: updated.status,
  };
}
