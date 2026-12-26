import { describe, expect, it } from 'vitest';
import { getTxToastFeedback } from '../src/components/TxStatusCard.js';
import type { BlockchainTransactionDto, BlockchainTxStatus } from '../src/types/api.js';

function makeTx(
  status: BlockchainTxStatus,
  overrides: Partial<BlockchainTransactionDto> = {}
): BlockchainTransactionDto {
  return {
    id: 'tx-1',
    idempotencyKey: 'idem-1',
    signerRole: 'LICENSING_AUTHORITY',
    signerAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    contractAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
    chainId: 31337,
    action: 'issueLicense',
    txHash: '0x' + 'aa'.repeat(32),
    nonce: 1,
    status,
    blockNumber: status === 'CONFIRMED' ? '9' : null,
    blockHash: null,
    gasUsed: null,
    confirmations: status === 'CONFIRMED' ? 1 : 0,
    retryCount: 0,
    lastErrorCode: null,
    lastErrorMessage: null,
    licenseId: 'lic-1',
    broadcastAt: '2026-12-26T10:00:00.000Z',
    minedAt: null,
    confirmedAt: null,
    createdAt: '2026-12-26T10:00:00.000Z',
    updatedAt: '2026-12-26T10:00:00.000Z',
    ...overrides,
  };
}

describe('getTxToastFeedback', () => {
  it('returns success variant for CONFIRMED', () => {
    const fb = getTxToastFeedback(makeTx('CONFIRMED'), 'License issued on-chain.');
    expect(fb.variant).toBe('success');
    expect(fb.message).toBe('License issued on-chain.');
  });

  it.each(['PENDING', 'BROADCAST', 'MINED'] as const)(
    'returns informational feedback (never success) for %s',
    (status) => {
      const fb = getTxToastFeedback(makeTx(status), 'License issued on-chain.');
      expect(fb.variant).toBe('info');
      expect(fb.message).toContain(status);
    }
  );

  it.each(['FAILED', 'DROPPED'] as const)(
    'returns error feedback with sanitized backend error message for %s',
    (status) => {
      const fb = getTxToastFeedback(
        makeTx(status, {
          lastErrorCode: 'EXECUTION_REVERTED',
          lastErrorMessage: 'On-chain transaction reverted (receipt status 0).',
        }),
        'License issued on-chain.'
      );
      expect(fb.variant).toBe('error');
      expect(fb.message).toContain('On-chain transaction reverted');
      expect(fb.message).not.toContain('0xac0974bec');
    }
  );
});
