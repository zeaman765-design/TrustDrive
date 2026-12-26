import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { ShieldCheck, ExternalLink, Search, Printer, History } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.js';
import { frontendEnv } from '../../config/env.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { LoadingSpinner } from '../../components/LoadingSpinner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import type { LicenseDto } from '../../types/api.js';

const DEMO_SAMPLE_LICENSE: LicenseDto = {
  id: '00000000-0000-4000-8000-000000000302',
  onChainLicenseId:
    '0xd2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2',
  licenseNumber: 'TD-TEST-2026-0002',
  applicantId: '00000000-0000-4000-8000-000000000101',
  cycleId: null,
  previousLicenseId: '00000000-0000-4000-8000-000000000301',
  category: 2,
  status: 'ACTIVE',
  metadataHash:
    '0xe2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2',
  verificationHash:
    '0xf2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2',
  issuerAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  issuedByUserId: '00000000-0000-4000-8000-000000000001',
  issuedAt: '2026-01-10T10:00:00.000Z',
  expiresAt: '2029-01-10T10:00:00.000Z',
  suspendedAt: null,
  revokedAt: null,
  createdAt: '2026-01-10T10:00:00.000Z',
  updatedAt: '2026-01-10T10:00:00.000Z',
};

export function DigitalLicensePage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { user, token } = useAuth();
  const [license, setLicense] = useState<LicenseDto | null>(null);
  const [availableLicenses, setAvailableLicenses] = useState<LicenseDto[]>([]);
  const [lookupId, setLookupId] = useState(id ?? '');
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (token && user && user.role !== 'DRIVER' && user.role !== 'ADMINISTRATOR') {
      apiClient
        .listLicenses({ limit: 25 })
        .then((res) => {
          setAvailableLicenses(res.items);
          if (!id && res.items[0]) {
            setLicense(res.items[0]);
            setLookupId(res.items[0].id);
          }
        })
        .catch((err) => {
          setError(
            err instanceof ApiClientError
              ? err.message
              : 'Failed to load issued licenses from backend.'
          );
        });
    }
  }, [token, user, id]);

  useEffect(() => {
    const isDemoSession = !token || user?.role === 'DRIVER' || user?.role === 'ADMINISTRATOR';
    if (id && token && !isDemoSession) {
      setLoading(true);
      setError(null);
      apiClient
        .getLicenseById(id)
        .then((lic) => {
          setLicense(lic);
          setLookupId(lic.id);
        })
        .catch((err) => {
          setError(err instanceof ApiClientError ? err.message : 'Unable to load license.');
        })
        .finally(() => setLoading(false));
    } else if (isDemoSession && !id) {
      setLicense(DEMO_SAMPLE_LICENSE);
      setError(null);
    } else if (isDemoSession && id) {
      setLicense(null);
      setError(
        'Demo/unauthenticated sessions cannot fetch private license records by UUID. Use Public Verification or sign in as an operational role.'
      );
    }
  }, [id, token, user?.role]);

  const handleLookup = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = lookupId.trim();
    if (!cleaned) return;
    if (token) {
      navigate(`/license/${encodeURIComponent(cleaned)}`);
    } else {
      navigate(`/verify/${encodeURIComponent(cleaned)}`);
    }
  };

  const qrTargetUrl = license
    ? `${frontendEnv.publicVerifyBaseUrl}/${license.onChainLicenseId}`
    : '';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Digital Driver&apos;s License & QR</h1>
          <p className="mt-1 text-sm text-slate-500">
            Mobile-ready digital license card with verifiable QR code, lifecycle history, and print/PDF export.
          </p>
        </div>
        {license ? (
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Printer className="h-4 w-4" />
            <span>Print / Save PDF</span>
          </button>
        ) : null}
      </div>

      {token ? (
        <div className="flex flex-col gap-3 sm:flex-row print:hidden">
          {availableLicenses.length > 0 ? (
            <select
              aria-label="Select issued license"
              value={license?.id ?? ''}
              onChange={(e) => {
                if (e.target.value) {
                  navigate(`/license/${encodeURIComponent(e.target.value)}`);
                }
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:w-72"
            >
              <option value="">Choose backend license...</option>
              {availableLicenses.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.licenseNumber} · Cat {l.category} ({l.status})
                </option>
              ))}
            </select>
          ) : null}

          <form onSubmit={handleLookup} className="flex flex-1 gap-2">
            <input
              aria-label="Lookup license UUID"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              placeholder="Enter License UUID..."
              className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <Search className="h-4 w-4" />
              <span>Load</span>
            </button>
          </form>
        </div>
      ) : (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900 print:hidden">
          Showing simulated sample digital license card. Sign in as an operational role to load live backend records, or{' '}
          <Link to="/verify" className="font-semibold underline">
            verify any license ID publicly
          </Link>
          .
        </div>
      )}

      {error ? <ErrorBanner message={error} onDismiss={() => setError(null)} /> : null}
      {loading ? <LoadingSpinner label="Loading digital license..." /> : null}

      {license ? (
        <div className="space-y-6">
          <div className="mx-auto max-w-xl overflow-hidden rounded-2xl border border-slate-300 bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 p-6 text-white shadow-xl print:border-slate-400 print:shadow-none">
            <div className="flex items-start justify-between gap-4 border-b border-white/15 pb-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-7 w-7 text-emerald-400" />
                <div>
                  <div className="text-xs font-semibold uppercase tracking-widest text-emerald-300">
                    TrustDrive Prototype
                  </div>
                  <div className="text-lg font-bold">Digital Driver&apos;s License</div>
                </div>
              </div>
              <StatusBadge status={license.status} />
            </div>

            <div className="mt-5 grid gap-5 sm:grid-cols-[1fr_auto] sm:items-center">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-slate-400">
                    License Number
                  </dt>
                  <dd className="font-mono font-semibold text-white">{license.licenseNumber}</dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-slate-400">Category</dt>
                  <dd className="font-semibold text-white">Category {license.category}</dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-slate-400">Issued</dt>
                  <dd className="text-slate-200">
                    {license.issuedAt
                      ? new Date(license.issuedAt).toLocaleDateString()
                      : 'Pending'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-slate-400">Expires</dt>
                  <dd className="text-slate-200">
                    {new Date(license.expiresAt).toLocaleDateString()}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-[11px] uppercase tracking-wider text-slate-400">
                    Verification Hash Snippet
                  </dt>
                  <dd className="font-mono text-xs text-emerald-300">
                    {license.verificationHash.slice(0, 18)}…{license.verificationHash.slice(-6)}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-col items-center rounded-xl bg-white p-3 text-slate-900">
                <QRCodeSVG value={qrTargetUrl} size={132} level="M" />
                <span className="mt-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Scan to Verify
                </span>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-4 text-xs text-slate-300">
              <span className="truncate font-mono">
                ID: {license.onChainLicenseId.slice(0, 18)}…
              </span>
              <Link
                to={`/verify/${encodeURIComponent(license.onChainLicenseId)}`}
                className="inline-flex items-center gap-1 font-semibold text-emerald-300 hover:text-emerald-200 print:hidden"
              >
                <span>Open Public Verification</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          <div className="mx-auto max-w-xl rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <History className="h-4 w-4 text-slate-500" />
              <span>License Lifecycle & Lineage History</span>
            </div>
            <dl className="mt-3 grid gap-3 text-xs text-slate-600 sm:grid-cols-2">
              <div>
                <dt className="font-medium text-slate-500">Issued Timestamp</dt>
                <dd>{license.issuedAt ? new Date(license.issuedAt).toLocaleString() : 'Pending'}</dd>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Expiration Timestamp</dt>
                <dd>{new Date(license.expiresAt).toLocaleString()}</dd>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Suspended At</dt>
                <dd>{license.suspendedAt ? new Date(license.suspendedAt).toLocaleString() : '—'}</dd>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Revoked At</dt>
                <dd>{license.revokedAt ? new Date(license.revokedAt).toLocaleString() : '—'}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-medium text-slate-500">Issuer Wallet</dt>
                <dd className="truncate font-mono">{license.issuerAddress}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-medium text-slate-500">Prior Replaced License</dt>
                <dd className="font-mono">
                  {license.previousLicenseId ? (
                    <Link
                      to={`/license/${encodeURIComponent(license.previousLicenseId)}`}
                      className="text-emerald-700 hover:underline"
                    >
                      {license.previousLicenseId}
                    </Link>
                  ) : (
                    'None (Initial Issuance)'
                  )}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      ) : null}
    </div>
  );
}
