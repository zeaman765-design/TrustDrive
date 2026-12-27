import { useCallback, useEffect, useState } from 'react';
import { Activity, Shield, Users, CheckCircle2, RefreshCw } from 'lucide-react';
import { apiClient } from '../../api/client.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { KpiCard } from '../../components/KpiCard.js';
import { LoadingSpinner } from '../../components/LoadingSpinner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { DataTable, type DataTableColumn } from '../../components/DataTable.js';
import type { HealthResponse } from '../../types/api.js';

interface RoleSummaryRow {
  role: string;
  onChainRole: string;
  responsibility: string;
  runtimeKeyPolicy: string;
}

const ROLE_MATRIX: readonly RoleSummaryRow[] = [
  {
    role: 'LICENSING_AUTHORITY',
    onChainRole: 'LICENSING_AUTHORITY_ROLE',
    responsibility: 'Start/cancel cycles, issue, renew, suspend, reinstate, revoke',
    runtimeKeyPolicy: 'Isolated Backend Signer',
  },
  {
    role: 'DRIVING_SCHOOL',
    onChainRole: 'DRIVING_SCHOOL_ROLE',
    responsibility: 'Record driving school training completion',
    runtimeKeyPolicy: 'Isolated Backend Signer',
  },
  {
    role: 'EXAMINER',
    onChainRole: 'EXAMINER_ROLE',
    responsibility: 'Record PASSED / FAILED examination outcomes',
    runtimeKeyPolicy: 'Isolated Backend Signer',
  },
  {
    role: 'VERIFIER',
    onChainRole: 'VERIFIER_ROLE',
    responsibility: 'Checkpoint license verification & optional on-chain audit',
    runtimeKeyPolicy: 'Isolated Backend Signer',
  },
];

export function AdminDashboard() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const checkHealth = useCallback(() => {
    setLoading(true);
    setError(null);
    const start = performance.now();
    apiClient
      .getHealth()
      .then((res) => {
        setHealth(res);
        setLatencyMs(Math.round(performance.now() - start));
      })
      .catch(() => {
        setHealth(null);
        setLatencyMs(null);
        setError('Backend health endpoint is unreachable.');
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    checkHealth();
  }, [checkHealth]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(checkHealth, 10_000);
    return () => clearInterval(timer);
  }, [autoRefresh, checkHealth]);

  const columns: DataTableColumn<RoleSummaryRow>[] = [
    { key: 'role', header: 'Backend Role', render: (r) => <StatusBadge status={r.role} tone="blue" /> },
    { key: 'onChain', header: 'On-Chain Role', render: (r) => <code className="text-xs">{r.onChainRole}</code> },
    { key: 'resp', header: 'Responsibility', render: (r) => r.responsibility },
    { key: 'policy', header: 'Key Policy', render: (r) => <StatusBadge status={r.runtimeKeyPolicy} tone="green" /> },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Administrator System Health & Overview</h1>
          <p className="mt-1 text-sm text-slate-500">
            Live backend health monitoring, role separation matrix, and governance posture.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Auto-refresh (10s)</span>
          </label>
          <button
            type="button"
            onClick={checkHealth}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Health</span>
          </button>
        </div>
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Backend Status"
          value={loading && !health ? '...' : health?.status.toUpperCase() ?? 'DOWN'}
          hint={
            health
              ? `Checked ${new Date(health.timestamp).toLocaleTimeString()} (${latencyMs ?? 0}ms)`
              : 'Liveness check'
          }
          icon={<Activity className="h-4 w-4" />}
        />
        <KpiCard
          label="Operational Roles"
          value={4}
          hint="Authority, School, Examiner, Verifier"
          icon={<Users className="h-4 w-4" />}
        />
        <KpiCard
          label="Admin Key Policy"
          value="Isolated"
          hint="DEFAULT_ADMIN_ROLE excluded from API"
          icon={<Shield className="h-4 w-4" />}
        />
        <KpiCard
          label="Client Environment"
          value={import.meta.env.PROD ? 'Production' : 'Development'}
          hint={
            import.meta.env.PROD
              ? 'Built for hosted deployment'
              : 'Local Vite development build'
          }
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
      </div>

      {loading && !health ? <LoadingSpinner label="Checking system health..." /> : null}

      <div className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Operational Role Separation</h2>
        <DataTable columns={columns} rows={ROLE_MATRIX} rowKey={(r) => r.role} />
      </div>
    </div>
  );
}
