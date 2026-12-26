import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../src/api/client.js';
import { TxStatusCard } from '../src/components/TxStatusCard.js';
import type { BlockchainTransactionDto, BlockchainTxStatus } from '../src/types/api.js';

function makeTx(
  status: BlockchainTxStatus,
  overrides: Partial<BlockchainTransactionDto> = {}
): BlockchainTransactionDto {
  return {
    id: 'tx-poll-1',
    idempotencyKey: 'idem-poll-1',
    signerRole: 'LICENSING_AUTHORITY',
    signerAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    contractAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
    chainId: 31337,
    action: 'issueLicense',
    txHash: '0x' + 'bb'.repeat(32),
    nonce: 2,
    status,
    blockNumber: null,
    blockHash: null,
    gasUsed: null,
    confirmations: 0,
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

describe('TxStatusCard', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('displays transaction status and sanitized error details for FAILED transactions without polling', () => {
    vi.useFakeTimers();
    const getTxSpy = vi.spyOn(apiClient, 'getTransactionById');

    render(
      <TxStatusCard
        transaction={makeTx('FAILED', {
          lastErrorCode: 'EXECUTION_REVERTED',
          lastErrorMessage: 'On-chain transaction reverted (receipt status 0).',
        })}
      />
    );

    expect(screen.getByText('FAILED')).toBeInTheDocument();
    expect(screen.getByText('EXECUTION_REVERTED')).toBeInTheDocument();
    expect(
      screen.getByText('On-chain transaction reverted (receipt status 0).')
    ).toBeInTheDocument();
    expect(screen.queryByText(/Polling confirmation/i)).not.toBeInTheDocument();
    expect(getTxSpy).not.toHaveBeenCalled();
  });

  it('polls pending transactions sequentially and stops after CONFIRMED', async () => {
    vi.useFakeTimers();
    const onUpdate = vi.fn();
    const getTxSpy = vi
      .spyOn(apiClient, 'getTransactionById')
      .mockResolvedValueOnce(makeTx('MINED'))
      .mockResolvedValueOnce(makeTx('CONFIRMED', { confirmations: 1, blockNumber: '12' }));

    render(
      <TxStatusCard
        transaction={makeTx('BROADCAST')}
        onTransactionUpdate={onUpdate}
        pollIntervalMs={1000}
      />
    );

    expect(screen.getByText(/Polling confirmation/i)).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getTxSpy).toHaveBeenCalledTimes(1);
    expect(getTxSpy).toHaveBeenCalledWith('tx-poll-1');
    expect(screen.getAllByText('MINED').length).toBeGreaterThanOrEqual(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getTxSpy).toHaveBeenCalledTimes(2);
    expect(screen.getAllByText('CONFIRMED').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/Polling confirmation/i)).not.toBeInTheDocument();
    expect(onUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'CONFIRMED' })
    );

    // No further polling after terminal CONFIRMED state
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(getTxSpy).toHaveBeenCalledTimes(2);
  });

  it('recovers from temporary network errors without losing the transaction ID', async () => {
    vi.useFakeTimers();
    const getTxSpy = vi
      .spyOn(apiClient, 'getTransactionById')
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce(makeTx('CONFIRMED', { confirmations: 1 }));

    render(<TxStatusCard transaction={makeTx('PENDING')} pollIntervalMs={1000} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(
      screen.getByText(/Temporary network error checking status; retrying/i)
    ).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getTxSpy).toHaveBeenCalledTimes(2);
    expect(getTxSpy).toHaveBeenNthCalledWith(2, 'tx-poll-1');
    expect(screen.getAllByText('CONFIRMED').length).toBeGreaterThanOrEqual(2);
  });

  it('cleans up polling timers on unmount', async () => {
    vi.useFakeTimers();
    const getTxSpy = vi
      .spyOn(apiClient, 'getTransactionById')
      .mockResolvedValue(makeTx('BROADCAST'));

    const { unmount } = render(
      <TxStatusCard transaction={makeTx('BROADCAST')} pollIntervalMs={1000} />
    );

    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(getTxSpy).not.toHaveBeenCalled();
  });
});
