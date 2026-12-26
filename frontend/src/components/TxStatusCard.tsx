import { StatusBadge } from './StatusBadge.js';
import type { BlockchainTransactionDto } from '../types/api.js';

const STEPS = ['PENDING', 'BROADCAST', 'MINED', 'CONFIRMED'] as const;

export function TxStatusCard({
  transaction,
  deduplicated,
}: {
  transaction: BlockchainTransactionDto;
  deduplicated?: boolean;
}) {
  const activeIdx = STEPS.indexOf(transaction.status as (typeof STEPS)[number]);
  const isTerminalError =
    transaction.status === 'FAILED' || transaction.status === 'DROPPED';

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Blockchain Transaction ({transaction.action})
          </span>
          {deduplicated ? (
            <span className="ml-2 rounded bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
              Idempotent Replay
            </span>
          ) : null}
        </div>
        <StatusBadge status={transaction.status} />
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

      <dl className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
        <div>
          <dt className="font-medium text-slate-500">Idempotency Key</dt>
          <dd className="truncate font-mono">{transaction.idempotencyKey}</dd>
        </div>
        <div>
          <dt className="font-medium text-slate-500">Transaction Hash</dt>
          <dd className="truncate font-mono">{transaction.txHash ?? 'Pending broadcast'}</dd>
        </div>
      </dl>
    </div>
  );
}
