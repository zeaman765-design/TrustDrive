import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, RefreshCw, Ban, Users, Search } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client.js';
import { DataTable, type DataTableColumn } from '../../components/DataTable.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { KpiCard } from '../../components/KpiCard.js';
import { LoadingSpinner } from '../../components/LoadingSpinner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import type { LicenseDto, QualificationCycleDto } from '../../types/api.js';

export function LicensingAuthorityDashboard() {
  const [cycles, setCycles] = useState<QualificationCycleDto[]>([]);
  const [licenses, setLicenses] = useState<LicenseDto[]>([]);
  const [applicantTotal, setApplicantTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      apiClient.listApplicants({ limit: 1 }),
      apiClient.listCycles({ limit: 50 }),
      apiClient.listLicenses({ limit: 50 }),
    ])
      .then(([appRes, cycRes, licRes]) => {
        setApplicantTotal(appRes.total);
        setCycles(cycRes.items);
        setLicenses(licRes.items);
      })
      .catch((err) => {
        setError(err instanceof ApiClientError ? err.message : 'Failed to load authority data.');
      })
      .finally(() => setLoading(false));
  }, []);

  const readyToIssue = cycles.filter(
    (c) => c.status === 'IN_PROGRESS' && c.trainingCompleted && c.examResult === 'PASSED'
  );
  const activeLicenses = licenses.filter((l) => l.status === 'ACTIVE');
  const flaggedLicenses = licenses.filter(
    (l) => l.status === 'SUSPENDED' || l.status === 'REVOKED'
  );

  const filteredLicenses = licenses.filter((l) => {
    if (statusFilter !== 'ALL' && l.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        l.licenseNumber.toLowerCase().includes(q) ||
        l.onChainLicenseId.toLowerCase().includes(q) ||
        `cat ${l.category}`.includes(q)
      );
    }
    return true;
  });

  const licenseCols: DataTableColumn<LicenseDto>[] = [
    {
      key: 'num',
      header: 'License #',
      render: (l) => <span className="font-mono text-xs font-semibold">{l.licenseNumber}</span>,
    },
    { key: 'cat', header: 'Category', render: (l) => `Cat ${l.category}` },
    { key: 'status', header: 'Status', render: (l) => <StatusBadge status={l.status} /> },
    {
      key: 'expires',
      header: 'Expires',
      render: (l) => new Date(l.expiresAt).toLocaleDateString(),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (l) => (
        <div className="flex items-center gap-3 text-xs font-medium">
          <Link to={`/license/${l.id}`} className="text-sky-700 hover:underline">
            Digital Card
          </Link>
          <Link
            to={`/verify/${l.onChainLicenseId}`}
            className="text-emerald-700 hover:underline"
          >
            Public Verify
          </Link>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Licensing Authority Dashboard</h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage cycles, issue licenses, and oversee renewals, suspensions, and revocations.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/workflows/applicants"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            + Register Applicant
          </Link>
          <Link
            to="/workflows/transactions"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Tx Monitor
          </Link>
          <Link
            to="/workflows/issue"
            className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            Issue License
          </Link>
        </div>
      </div>

      {error ? <ErrorBanner message={error} onDismiss={() => setError(null)} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Applicants" value={applicantTotal} icon={<Users className="h-4 w-4" />} />
        <KpiCard
          label="Ready for Issuance"
          value={readyToIssue.length}
          hint="Training + PASSED exam complete"
          icon={<Award className="h-4 w-4" />}
        />
        <KpiCard
          label="Active Licenses"
          value={activeLicenses.length}
          icon={<RefreshCw className="h-4 w-4" />}
        />
        <KpiCard
          label="Suspended / Revoked"
          value={flaggedLicenses.length}
          icon={<Ban className="h-4 w-4" />}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            aria-label="Search licenses"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search license # or 0x ID..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm"
          />
        </div>
        <select
          aria-label="Filter licenses by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="PENDING">PENDING</option>
          <option value="SUSPENDED">SUSPENDED</option>
          <option value="REVOKED">REVOKED</option>
          <option value="EXPIRED">EXPIRED</option>
        </select>
      </div>

      {loading ? (
        <LoadingSpinner label="Loading authority records..." />
      ) : (
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            Issued Licenses ({filteredLicenses.length})
          </h2>
          <DataTable
            columns={licenseCols}
            rows={filteredLicenses}
            rowKey={(l) => l.id}
            emptyTitle="No matching licenses"
            emptyDescription="Complete a qualification cycle to issue a license."
          />
        </div>
      )}
    </div>
  );
}
