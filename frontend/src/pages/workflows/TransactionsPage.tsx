import { useState, type FormEvent } from 'react';
import { Search } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { LoadingSpinner } from '../../components/LoadingSpinner.js';
import { TxStatusCard } from '../../components/TxStatusCard.js';
import type { BlockchainTransactionDto } from '../../types/api.js';

export function TransactionsPage() {
  const [lookupMode, setLookupMode] = useState<'id' | 'key'>('key');
  const [query, setQuery] = useState('');
  const [transaction, setTransaction] = useState<BlockchainTransactionDto | null>(null);
  const [history, setHistory] = useState<BlockchainTransactionDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);

  const handleLookup = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = query.trim();
    if (!cleaned) return;

    setLoading(true);
    setError(null);
    try {
      const tx =
        lookupMode === 'id'
          ? await apiClient.getTransactionById(cleaned)
          : await apiClient.getTransactionByKey(cleaned);
      setTransaction(tx);
      setHistory((prev) => [tx, ...prev.filter((item) => item.id !== tx.id)].slice(0, 10));
    } catch (err) {
      setTransaction(null);
      setError(
        err instanceof ApiClientError
          ? { code: err.code, message: err.message }
          : { message: 'Failed to look up transaction.' }
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Transaction & Audit Monitor</h1>
        <p className="mt-1 text-sm text-slate-500">
          Inspect blockchain transaction lifecycle status, nonces, block numbers, and error codes by UUID or Idempotency-Key.
        </p>
      </div>

      <form
        onSubmit={handleLookup}
        className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row"
      >
        <select
          aria-label="Transaction lookup mode"
          value={lookupMode}
          onChange={(e) => setLookupMode(e.target.value as 'id' | 'key')}
          className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700"
        >
          <option value="key">By Idempotency-Key</option>
          <option value="id">By Transaction UUID</option>
        </select>

        <input
          type="text"
          aria-label="Transaction ID or Idempotency Key"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={
            lookupMode === 'key' ? 'e.g. cycle-start-...' : 'e.g. 00000000-0000-4000-...'
          }
          className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />

        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          <Search className="h-4 w-4" />
          <span>Inspect</span>
        </button>
      </form>

      {error ? (
        <ErrorBanner code={error.code} message={error.message} onDismiss={() => setError(null)} />
      ) : null}

      {loading ? <LoadingSpinner label="Fetching transaction record..." /> : null}

      {transaction ? (
        <div className="space-y-4">
          <TxStatusCard
            transaction={transaction}
            onTransactionUpdate={(updated) => {
              setTransaction(updated);
              setHistory((prev) =>
                [updated, ...prev.filter((item) => item.id !== updated.id)].slice(0, 10)
              );
            }}
          />
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600 shadow-xs">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">On-Chain Audit Details</h2>
            <dl className="grid gap-3 sm:grid-cols-3">
              <div>
                <dt className="font-medium text-slate-500">Signer Role</dt>
                <dd className="font-semibold text-slate-800">{transaction.signerRole}</dd>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Nonce</dt>
                <dd className="font-mono">{transaction.nonce ?? '—'}</dd>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Block Number</dt>
                <dd className="font-mono">{transaction.blockNumber ?? 'Pending'}</dd>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Confirmations</dt>
                <dd>{transaction.confirmations}</dd>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Gas Used</dt>
                <dd className="font-mono">{transaction.gasUsed ?? '—'}</dd>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Last Error</dt>
                <dd className="text-rose-700">
                  {transaction.lastErrorCode
                    ? `${transaction.lastErrorCode}: ${transaction.lastErrorMessage ?? ''}`
                    : 'None'}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      ) : null}

      {history.length > 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Recent Session Lookups</h2>
          <ul className="divide-y divide-slate-100 text-xs">
            {history.map((item) => (
              <li key={item.id} className="flex items-center justify-between py-2">
                <span className="font-mono">{item.idempotencyKey}</span>
                <span className="font-semibold text-slate-700">
                  {item.action} · {item.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
