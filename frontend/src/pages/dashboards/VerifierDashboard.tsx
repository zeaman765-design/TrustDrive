import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { QrCode, Search, ShieldCheck } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client.js';
import { DataTable, type DataTableColumn } from '../../components/DataTable.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { KpiCard } from '../../components/KpiCard.js';
import { LoadingSpinner } from '../../components/LoadingSpinner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import type { LicenseDto } from '../../types/api.js';

export function VerifierDashboard() {
  const [licenseInput, setLicenseInput] = useState('');
  const [licenses, setLicenses] = useState<LicenseDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    apiClient
      .listLicenses({ limit: 15 })
      .then((res) => setLicenses(res.items))
      .catch((err) => {
        setError(
          err instanceof ApiClientError ? err.message : 'Failed to load recent licenses.'
        );
      })
      .finally(() => setLoading(false));
  }, []);

  const handleLookup = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = licenseInput.trim();
    if (!trimmed) return;
    navigate(`/verify/${encodeURIComponent(trimmed)}`);
  };

  const cols: DataTableColumn<LicenseDto>[] = [
    {
      key: 'num',
      header: 'License #',
      render: (l) => <span className="font-mono text-xs font-semibold">{l.licenseNumber}</span>,
    },
    { key: 'cat', header: 'Category', render: (l) => `Cat ${l.category}` },
    { key: 'status', header: 'Status', render: (l) => <StatusBadge status={l.status} /> },
    {
      key: 'verify',
      header: 'Checkpoint Check',
      render: (l) => (
        <div className="flex gap-3 text-xs font-medium">
          <Link
            to={`/verify/${encodeURIComponent(l.onChainLicenseId)}`}
            className="text-emerald-700 hover:underline"
          >
            Verify Now
          </Link>
          <Link to={`/license/${l.id}`} className="text-sky-700 hover:underline">
            View Card
          </Link>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Verifier Dashboard</h1>
          <p className="mt-1 text-sm text-slate-500">
            Quickly verify driver license authenticity by scanning a QR code or entering a license ID.
          </p>
        </div>
        <Link
          to="/verify"
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
        >
          <QrCode className="h-4 w-4" />
          <span>Open QR Scanner</span>
        </Link>
      </div>

      {error ? <ErrorBanner message={error} onDismiss={() => setError(null)} /> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <KpiCard
          label="Verification Mode"
          value="Zero-PII Read"
          hint="Reads on-chain status without exposing personal details"
          icon={<ShieldCheck className="h-4 w-4" />}
        />
        <KpiCard
          label="Checkpoint Logging"
          value="VERIFIER_ROLE"
          hint="Authenticated checks are recorded to VerificationRecord"
          icon={<QrCode className="h-4 w-4" />}
        />
      </div>

      <form
        onSubmit={handleLookup}
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <h2 className="text-sm font-semibold text-slate-900">Quick License Lookup</h2>
        <div className="mt-3 flex gap-2">
          <input
            type="text"
            aria-label="License UUID or on-chain ID"
            value={licenseInput}
            onChange={(e) => setLicenseInput(e.target.value)}
            placeholder="Enter license UUID or 0x... on-chain license ID"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <Search className="h-4 w-4" />
            <span>Verify</span>
          </button>
        </div>
      </form>

      {loading ? (
        <LoadingSpinner label="Loading recent licenses..." />
      ) : (
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Recent Licenses</h2>
          <DataTable
            columns={cols}
            rows={licenses}
            rowKey={(l) => l.id}
            emptyTitle="No issued licenses found"
          />
        </div>
      )}
    </div>
  );
}
