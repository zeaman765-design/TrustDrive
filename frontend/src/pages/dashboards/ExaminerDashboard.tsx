import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, CheckCircle2, XCircle, Search } from 'lucide-react';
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

export function ExaminerDashboard() {
  const { pushToast } = useToast();
  const [applicants, setApplicants] = useState<ApplicantDto[]>([]);
  const [cycles, setCycles] = useState<QualificationCycleDto[]>([]);
  const [filterMode, setFilterMode] = useState<'PENDING' | 'ALL' | 'PASSED'>('PENDING');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [txResult, setTxResult] = useState<{
    transaction: BlockchainTransactionDto;
    deduplicated: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const examKeyRef = useRef<IdempotencyKeySlot | null>(null);

  const loadData = () => {
    Promise.all([apiClient.listApplicants({ limit: 50 }), apiClient.listCycles({ limit: 50 })])
      .then(([appRes, cycRes]) => {
        setApplicants(appRes.items);
        setCycles(cycRes.items);
      })
      .catch((err) => {
        setError(err instanceof ApiClientError ? err.message : 'Failed to load exam queue.');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
  }, []);

  const applicantMap = new Map(applicants.map((a) => [a.id, a]));

  const handleRecordExam = async (cycleId: string, result: 'PASSED' | 'FAILED') => {
    setBusyId(cycleId);
    setError(null);
    try {
      const key = resolveOperationIdempotencyKey(
        examKeyRef,
        `exam-${result.toLowerCase()}`,
        `${cycleId}|${result}`
      );
      const res = await apiClient.recordExam(cycleId, result, key);
      examKeyRef.current = null;
      setTxResult({ transaction: res.transaction, deduplicated: res.deduplicated });
      const fb = getTxToastFeedback(res.transaction, `Recorded exam ${result} on-chain.`);
      pushToast(fb.message, fb.variant);
      loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to record exam result.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingExams = cycles.filter(
    (c) => c.status === 'IN_PROGRESS' && c.trainingCompleted && c.examResult !== 'PASSED'
  );
  const passedExams = cycles.filter((c) => c.examResult === 'PASSED');
  const failedExams = cycles.filter((c) => c.examResult === 'FAILED');

  const visibleRows = cycles.filter((c) => {
    if (
      filterMode === 'PENDING' &&
      !(c.status === 'IN_PROGRESS' && c.trainingCompleted && c.examResult !== 'PASSED')
    ) {
      return false;
    }
    if (filterMode === 'PASSED' && c.examResult !== 'PASSED') {
      return false;
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const app = applicantMap.get(c.applicantId);
      return Boolean(
        app?.fullName.toLowerCase().includes(q) ||
          app?.nationalIdNumber.toLowerCase().includes(q) ||
          c.cycleType.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const cols: DataTableColumn<QualificationCycleDto>[] = [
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
    { key: 'exam', header: 'Exam Result', render: (c) => <StatusBadge status={c.examResult} /> },
    {
      key: 'actions',
      header: 'Record Outcome',
      render: (c) =>
        c.status === 'IN_PROGRESS' && c.trainingCompleted && c.examResult !== 'PASSED' ? (
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={busyId === c.id}
              onClick={() => void handleRecordExam(c.id, 'PASSED')}
              className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              PASS
            </button>
            <button
              type="button"
              disabled={busyId === c.id}
              onClick={() => void handleRecordExam(c.id, 'FAILED')}
              className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              FAIL
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Examiner Dashboard</h1>
          <p className="mt-1 text-sm text-slate-500">
            Review applicants eligible for examination and record PASS/FAIL results.
          </p>
        </div>
        <Link
          to="/workflows/exams"
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
        >
          Exam Workflow Page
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
              const fb = getTxToastFeedback(updated, 'Exam result confirmed on-chain.');
              pushToast(fb.message, fb.variant);
              loadData();
            }
          }}
        />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <KpiCard
          label="Pending / Retake Queue"
          value={pendingExams.length}
          hint="Training completed, awaiting PASS"
          icon={<ClipboardList className="h-4 w-4" />}
        />
        <KpiCard
          label="Passed Exams"
          value={passedExams.length}
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
        <KpiCard
          label="Failed Attempts"
          value={failedExams.length}
          icon={<XCircle className="h-4 w-4" />}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            aria-label="Search examination queue"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search applicant or cycle..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm"
          />
        </div>
        <div className="flex gap-1.5">
          {(['PENDING', 'PASSED', 'ALL'] as const).map((mode) => (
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
        <LoadingSpinner label="Loading examination queue..." />
      ) : (
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            Examination Queue ({visibleRows.length})
          </h2>
          <DataTable
            columns={cols}
            rows={visibleRows}
            rowKey={(c) => c.id}
            emptyTitle="No matching examinations"
            emptyDescription="Applicants must complete driving school training before taking an exam."
          />
        </div>
      )}
    </div>
  );
}
