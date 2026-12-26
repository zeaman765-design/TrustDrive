import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, BookOpen, CheckCircle2, Search } from 'lucide-react';
import {
  apiClient,
  ApiClientError,
  resolveOperationIdempotencyKey,
  type IdempotencyKeySlot,
} from '../../api/client.js';
import { DataTable, type DataTableColumn } from '../../components/DataTable.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { KpiCard } from '../../components/KpiCard.js';
import { LoadingSpinner } from '../../components/LoadingSpinner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { useToast } from '../../components/Toast.js';
import { TxStatusCard, getTxToastFeedback, isTerminalTxStatus } from '../../components/TxStatusCard.js';
import type { ApplicantDto, BlockchainTransactionDto, QualificationCycleDto } from '../../types/api.js';

export function DrivingSchoolDashboard() {
  const { pushToast } = useToast();
  const [applicants, setApplicants] = useState<ApplicantDto[]>([]);
  const [cycles, setCycles] = useState<QualificationCycleDto[]>([]);
  const [filterMode, setFilterMode] = useState<'ALL' | 'PENDING' | 'COMPLETED'>('ALL');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [txResult, setTxResult] = useState<{
    transaction: BlockchainTransactionDto;
    deduplicated: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const trainKeyRef = useRef<IdempotencyKeySlot | null>(null);

  const loadData = () => {
    Promise.all([apiClient.listApplicants({ limit: 50 }), apiClient.listCycles({ limit: 50 })])
      .then(([appRes, cycRes]) => {
        setApplicants(appRes.items);
        setCycles(cycRes.items);
      })
      .catch((err) => {
        setError(
          err instanceof ApiClientError ? err.message : 'Failed to load driving school records.'
        );
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
  }, []);

  const applicantMap = new Map(applicants.map((a) => [a.id, a]));

  const handleRecordTraining = async (cycleId: string) => {
    setBusyId(cycleId);
    setError(null);
    try {
      const key = resolveOperationIdempotencyKey(trainKeyRef, 'school-dash-train', cycleId);
      const res = await apiClient.recordTraining(cycleId, key);
      trainKeyRef.current = null;
      setTxResult({ transaction: res.transaction, deduplicated: res.deduplicated });
      const fb = getTxToastFeedback(res.transaction, 'Training completion recorded on-chain.');
      pushToast(fb.message, fb.variant);
      loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to record training.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingTraining = cycles.filter((c) => c.status === 'IN_PROGRESS' && !c.trainingCompleted);
  const completedTraining = cycles.filter((c) => c.trainingCompleted);

  const filteredCycles = cycles.filter((c) => {
    if (filterMode === 'PENDING' && (c.trainingCompleted || c.status !== 'IN_PROGRESS')) {
      return false;
    }
    if (filterMode === 'COMPLETED' && !c.trainingCompleted) {
      return false;
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const app = applicantMap.get(c.applicantId);
      const matchesApplicant =
        app?.fullName.toLowerCase().includes(q) ||
        app?.nationalIdNumber.toLowerCase().includes(q);
      const matchesCat = `cat ${c.category}`.includes(q) || c.cycleType.toLowerCase().includes(q);
      return Boolean(matchesApplicant || matchesCat);
    }
    return true;
  });

  const cycleCols: DataTableColumn<QualificationCycleDto>[] = [
    {
      key: 'applicant',
      header: 'Applicant',
      render: (c) => {
        const app = applicantMap.get(c.applicantId);
        return app ? (
          <div>
            <div className="font-medium text-slate-900">{app.fullName}</div>
            <div className="font-mono text-xs text-slate-500">{app.nationalIdNumber}</div>
          </div>
        ) : (
          <span className="font-mono text-xs">{c.applicantId.slice(0, 8)}…</span>
        );
      },
    },
    { key: 'cat', header: 'Category', render: (c) => `Cat ${c.category}` },
    { key: 'type', header: 'Cycle Type', render: (c) => <StatusBadge status={c.cycleType} /> },
    { key: 'num', header: 'Cycle #', render: (c) => `#${c.cycleNumber}` },
    {
      key: 'training',
      header: 'Training',
      render: (c) => (
        <StatusBadge
          status={c.trainingCompleted ? 'COMPLETED' : 'PENDING'}
          tone={c.trainingCompleted ? 'green' : 'amber'}
        />
      ),
    },
    { key: 'status', header: 'Cycle Status', render: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'action',
      header: 'Action',
      render: (c) =>
        c.status === 'IN_PROGRESS' && !c.trainingCompleted ? (
          <button
            type="button"
            disabled={busyId === c.id}
            onClick={() => void handleRecordTraining(c.id)}
            className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {busyId === c.id ? 'Recording...' : 'Mark Trained'}
          </button>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Driving School Dashboard</h1>
          <p className="mt-1 text-sm text-slate-500">
            Track registered applicants and record driving training completion.
          </p>
        </div>
        <Link
          to="/workflows/training"
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
        >
          Training Workflow Page
        </Link>
      </div>

      {error ? <ErrorBanner message={error} onDismiss={() => setError(null)} /> : null}

      {txResult ? (
        <TxStatusCard
          transaction={txResult.transaction}
          deduplicated={txResult.deduplicated}
          onTransactionUpdate={(updated) => {
            setTxResult((prev) => (prev ? { ...prev, transaction: updated } : null));
            if (isTerminalTxStatus(updated.status)) {
              const fb = getTxToastFeedback(updated, 'Training completion confirmed on-chain.');
              pushToast(fb.message, fb.variant);
              loadData();
            }
          }}
        />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <KpiCard
          label="Registered Applicants"
          value={applicants.length}
          icon={<Users className="h-4 w-4" />}
        />
        <KpiCard
          label="Pending Training"
          value={pendingTraining.length}
          hint="Active cycles awaiting school sign-off"
          icon={<BookOpen className="h-4 w-4" />}
        />
        <KpiCard
          label="Training Completed"
          value={completedTraining.length}
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            aria-label="Search driving school cycles"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search applicant or category..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm"
          />
        </div>
        <div className="flex gap-1.5">
          {(['ALL', 'PENDING', 'COMPLETED'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setFilterMode(mode)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                filterMode === mode
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <LoadingSpinner label="Loading training queue..." />
      ) : (
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            Qualification Cycles ({filteredCycles.length})
          </h2>
          <DataTable
            columns={cycleCols}
            rows={filteredCycles}
            rowKey={(c) => c.id}
            emptyTitle="No matching qualification cycles"
            emptyDescription="Licensing Authority must start a qualification cycle before training can be recorded."
          />
        </div>
      )}
    </div>
  );
}
