import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { apiClient, ApiClientError } from '../api/client.js';
import { StatusBadge } from './StatusBadge.js';
import type { BlockchainTransactionDto, BlockchainTxStatus } from '../types/api.js';

const STEPS = ['PENDING', 'BROADCAST', 'MINED', 'CONFIRMED'] as const;

export function isPendingTxStatus(status: BlockchainTxStatus): boolean {
  return status === 'PENDING' || status === 'BROADCAST' || status === 'MINED';
}

export function isTerminalTxStatus(status: BlockchainTxStatus): boolean {
  return status === 'CONFIRMED' || status === 'FAILED' || status === 'DROPPED';
}

export function getTxToastFeedback(
  tx: BlockchainTransactionDto,
  confirmedMessage: string,
  pendingMessage?: string
): { variant: 'success' | 'info' | 'error'; message: string } {
  if (tx.status === 'CONFIRMED') {
    return { variant: 'success', message: confirmedMessage };
  }
  if (tx.status === 'FAILED' || tx.status === 'DROPPED') {
    const detail = tx.lastErrorMessage ?? tx.lastErrorCode ?? 'Transaction did not confirm.';
    return {
      variant: 'error',
      message: `${tx.action} ${tx.status.toLowerCase()}: ${detail}`,
    };
  }
  return {
    variant: 'info',
    message:
      pendingMessage ??
      `${tx.action} submitted (${tx.status}). Waiting for on-chain confirmation...`,
  };
}

export function TxStatusCard({
  transaction,
  deduplicated,
  onTransactionUpdate,
  pollIntervalMs = 2500,
}: {
  transaction: BlockchainTransactionDto;
  deduplicated?: boolean;
  onTransactionUpdate?: (tx: BlockchainTransactionDto) => void;
  pollIntervalMs?: number;
}) {
  const [currentTx, setCurrentTx] = useState<BlockchainTransactionDto>(transaction);
  const [polling, setPolling] = useState<boolean>(isPendingTxStatus(transaction.status));
  const [pollWarning, setPollWarning] = useState<string | null>(null);
  const onUpdateRef = useRef(onTransactionUpdate);
  onUpdateRef.current = onTransactionUpdate;

  useEffect(() => {
    setCurrentTx(transaction);
    setPolling(isPendingTxStatus(transaction.status));
    setPollWarning(null);
  }, [transaction]);

  useEffect(() => {
    if (!isPendingTxStatus(currentTx.status)) {
      setPolling(false);
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;

    const pollOnce = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      setPolling(true);
      try {
        const latest = await apiClient.getTransactionById(currentTx.id);
        if (cancelled) return;
        setPollWarning(null);
        setCurrentTx(latest);
        onUpdateRef.current?.(latest);
        if (isTerminalTxStatus(latest.status)) {
          setPolling(false);
          return;
        }
      } catch (err) {
        if (cancelled) return;
        setPollWarning(
          err instanceof ApiClientError
            ? `Status check paused (${err.code}); retrying...`
            : 'Temporary network error checking status; retrying...'
        );
      } finally {
        inFlight = false;
      }

      if (!cancelled) {
        timerId = setTimeout(() => {
          void pollOnce();
        }, pollIntervalMs);
      }
    };

    timerId = setTimeout(() => {
      void pollOnce();
    }, pollIntervalMs);

    return () => {
      cancelled = true;
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    };
  }, [currentTx.id, currentTx.status, pollIntervalMs]);

  const activeIdx = STEPS.indexOf(currentTx.status as (typeof STEPS)[number]);
  const isTerminalError =
    currentTx.status === 'FAILED' || currentTx.status === 'DROPPED';

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Blockchain Transaction ({currentTx.action})
          </span>
          {deduplicated ? (
            <span className="rounded bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
              Idempotent Replay
            </span>
          ) : null}
          {polling ? (
            <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>Polling confirmation...</span>
            </span>
          ) : null}
        </div>
        <StatusBadge status={currentTx.status} />
      </div>

      <div className="mt-3 grid grid-cols-4 gap-2">
        {STEPS.map((step, idx) => {
          const reached = !isTerminalError && activeIdx >= idx;
          return (
            <div
              key={step}
              className={`rounded-lg border px-2 py-1.5 text-center text-xs font-medium ${
                reached
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-slate-50 text-slate-400'
              }`}
            >
              {step}
            </div>
          );
        })}
      </div>

      {isTerminalError || currentTx.lastErrorCode || currentTx.lastErrorMessage ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <div>
            <div className="font-semibold">
              {currentTx.lastErrorCode ?? `Transaction ${currentTx.status}`}
            </div>
            {currentTx.lastErrorMessage ? (
              <div className="mt-0.5 text-rose-800">{currentTx.lastErrorMessage}</div>
            ) : null}
          </div>
        </div>
      ) : null}

      {pollWarning ? (
        <div className="mt-2 text-[11px] text-amber-700">{pollWarning}</div>
      ) : null}

      <dl className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
        <div>
          <dt className="font-medium text-slate-500">Idempotency Key</dt>
          <dd className="truncate font-mono">{currentTx.idempotencyKey}</dd>
        </div>
        <div>
          <dt className="font-medium text-slate-500">Transaction Hash</dt>
          <dd className="truncate font-mono">{currentTx.txHash ?? 'Pending broadcast'}</dd>
        </div>
      </dl>
    </div>
  );
}
