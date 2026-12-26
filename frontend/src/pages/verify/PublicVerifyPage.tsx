import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, QrCode, Search, ShieldAlert, XCircle } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { LoadingSpinner } from '../../components/LoadingSpinner.js';
import { QrScannerPanel } from '../../components/QrScannerPanel.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import type { VerifyLicenseDto } from '../../types/api.js';

function extractLicenseIdFromScan(raw: string): string {
  const trimmed = raw.trim();
  try {
    const url = new URL(trimmed);
    const parts = url.pathname.split('/').filter(Boolean);
    return parts[parts.length - 1] ?? trimmed;
  } catch {
    return trimmed;
  }
}

export function PublicVerifyPage() {
  const { licenseId: routeLicenseId } = useParams<{ licenseId?: string }>();
  const navigate = useNavigate();

  const [inputId, setInputId] = useState(routeLicenseId ?? '');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [result, setResult] = useState<VerifyLicenseDto | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!routeLicenseId) {
      setResult(null);
      setNotFound(false);
      return;
    }
    setInputId(routeLicenseId);
    setLoading(true);
    setError(null);
    setNotFound(false);
    apiClient
      .verifyLicense(routeLicenseId)
      .then((res) => {
        setResult(res);
      })
      .catch((err) => {
        if (err instanceof ApiClientError && err.status === 404) {
          setNotFound(true);
          setResult(null);
        } else {
          setError(
            err instanceof ApiClientError ? err.message : 'Unable to verify license right now.'
          );
        }
      })
      .finally(() => setLoading(false));
  }, [routeLicenseId]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = inputId.trim();
    if (!cleaned) return;
    navigate(`/verify/${encodeURIComponent(cleaned)}`);
  };

  const handleScanDetected = useCallback(
    (raw: string) => {
      const extracted = extractLicenseIdFromScan(raw);
      setScannerOpen(false);
      setInputId(extracted);
      navigate(`/verify/${encodeURIComponent(extracted)}`);
    },
    [navigate]
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Public License Verification</h1>
        <p className="mt-1 text-sm text-slate-600">
          Verify driver license authenticity without signing in. No personal identity information is exposed.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            aria-label="License ID or verification hash"
            value={inputId}
            onChange={(e) => setInputId(e.target.value)}
            placeholder="Enter license UUID or 0x... on-chain license ID"
            className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            <Search className="h-4 w-4" />
            <span>Verify</span>
          </button>
          <button
            type="button"
            onClick={() => setScannerOpen((v) => !v)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            <QrCode className="h-4 w-4" />
            <span>{scannerOpen ? 'Close Camera' : 'Scan QR'}</span>
          </button>
        </form>

        {scannerOpen ? (
          <div className="mt-4">
            <QrScannerPanel onDetected={handleScanDetected} />
          </div>
        ) : null}
      </div>

      {error ? <ErrorBanner message={error} onDismiss={() => setError(null)} /> : null}
      {loading ? <LoadingSpinner label="Verifying license record..." /> : null}

      {notFound ? (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-900">
          <XCircle className="mt-0.5 h-6 w-6 shrink-0 text-rose-600" />
          <div>
            <div className="text-base font-bold">LICENSE NOT FOUND</div>
            <p className="mt-1 text-sm text-rose-800">
              No matching license record exists for the supplied identifier.
            </p>
          </div>
        </div>
      ) : null}

      {result ? (
        <div
          className={`rounded-2xl border p-6 shadow-xs ${
            result.isValid
              ? 'border-emerald-300 bg-emerald-50/60'
              : 'border-rose-300 bg-rose-50/60'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {result.isValid ? (
                <CheckCircle2 className="h-8 w-8 text-emerald-600" />
              ) : (
                <ShieldAlert className="h-8 w-8 text-rose-600" />
              )}
              <div>
                <div className="text-lg font-bold text-slate-900">
                  {result.isValid ? 'VALID LICENSE' : 'INVALID / INACTIVE LICENSE'}
                </div>
                <div className="text-xs text-slate-600">
                  Verified at {new Date(result.verifiedAt).toLocaleString()}
                </div>
              </div>
            </div>
            <StatusBadge status={result.effectiveStatus} />
          </div>

          <dl className="mt-5 grid gap-4 border-t border-slate-200/80 pt-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium uppercase text-slate-500">License Number</dt>
              <dd className="font-mono font-semibold text-slate-900">{result.licenseNumber}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase text-slate-500">Category</dt>
              <dd className="font-semibold text-slate-900">Category {result.category}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase text-slate-500">Issued Date</dt>
              <dd className="text-slate-800">
                {result.issuedAt ? new Date(result.issuedAt).toLocaleDateString() : 'N/A'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase text-slate-500">Expiration Date</dt>
              <dd className="text-slate-800">
                {new Date(result.expiresAt).toLocaleDateString()}
              </dd>
            </div>
          </dl>
        </div>
      ) : null}
    </div>
  );
}
