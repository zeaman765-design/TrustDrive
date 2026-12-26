import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { apiClient, ApiClientError, createIdempotencyKey } from '../../api/client.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { FormField } from '../../components/FormField.js';
import { useToast } from '../../components/Toast.js';
import { TxStatusCard } from '../../components/TxStatusCard.js';
import type {
  BlockchainTransactionDto,
  LicenseDto,
  QualificationCycleDto,
} from '../../types/api.js';

export function IssueLicensePage() {
  const { pushToast } = useToast();
  const [cycles, setCycles] = useState<QualificationCycleDto[]>([]);
  const [cycleId, setCycleId] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [expiresAt, setExpiresAt] = useState(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 2);
    return d.toISOString().slice(0, 10);
  });

  const [issuedLicense, setIssuedLicense] = useState<LicenseDto | null>(null);
  const [txResult, setTxResult] = useState<{
    transaction: BlockchainTransactionDto;
    deduplicated: boolean;
  } | null>(null);
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadReadyCycles = () => {
    apiClient
      .listCycles({ limit: 50, status: 'IN_PROGRESS' })
      .then((res) =>
        setCycles(res.items.filter((c) => c.trainingCompleted && c.examResult === 'PASSED'))
      )
      .catch(() => {});
  };

  useEffect(() => {
    loadReadyCycles();
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!cycleId) return;
    setError(null);
    setBusy(true);
    try {
      const res = await apiClient.issueLicense(
        {
          cycleId,
          expiresAt: new Date(`${expiresAt}T23:59:59.000Z`).toISOString(),
          licenseNumber: licenseNumber.trim() || undefined,
        },
        createIdempotencyKey('issue')
      );
      setIssuedLicense(res.license);
      setTxResult({ transaction: res.transaction, deduplicated: res.deduplicated });
      pushToast(`License ${res.license.licenseNumber} issued.`, 'success');
      loadReadyCycles();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? { code: err.code, message: err.message }
          : { message: 'Failed to issue license.' }
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Issue Driver License</h1>
        <p className="mt-1 text-sm text-slate-500">
          Select an approved qualification cycle with completed training and PASSED exam.
        </p>
      </div>

      {error ? (
        <ErrorBanner code={error.code} message={error.message} onDismiss={() => setError(null)} />
      ) : null}

      {txResult ? (
        <TxStatusCard transaction={txResult.transaction} deduplicated={txResult.deduplicated} />
      ) : null}

      {issuedLicense ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <div>
            Issued <strong>{issuedLicense.licenseNumber}</strong> (Status:{' '}
            <strong>{issuedLicense.status}</strong>)
          </div>
          <Link
            to={`/license/${issuedLicense.id}`}
            className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            Open Digital License & QR
          </Link>
        </div>
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <FormField label="Ready Qualification Cycle" htmlFor="issueCycle" required>
          <select
            id="issueCycle"
            required
            value={cycleId}
            onChange={(e) => setCycleId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Select eligible cycle...</option>
            {cycles.map((c) => (
              <option key={c.id} value={c.id}>
                Cycle #{c.cycleNumber} · Cat {c.category} ({c.cycleType})
              </option>
            ))}
          </select>
        </FormField>

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="License Number (Optional)"
            htmlFor="licNum"
            hint="Leave blank to auto-generate ETH-OR-..."
          >
            <input
              id="licNum"
              value={licenseNumber}
              onChange={(e) => setLicenseNumber(e.target.value)}
              placeholder="ETH-OR-2026-0001"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </FormField>

          <FormField label="Expiration Date" htmlFor="expiry" required>
            <input
              id="expiry"
              type="date"
              required
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </FormField>
        </div>

        <button
          type="submit"
          disabled={busy || !cycleId}
          className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {busy ? 'Issuing License...' : 'Issue License'}
        </button>
      </form>
    </div>
  );
}
