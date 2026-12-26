import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  apiClient,
  ApiClientError,
  resolveOperationIdempotencyKey,
  type IdempotencyKeySlot,
} from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { FormField } from '../../components/FormField.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { useToast } from '../../components/Toast.js';
import { TxStatusCard, getTxToastFeedback, isTerminalTxStatus } from '../../components/TxStatusCard.js';
import type {
  ApplicantDto,
  BlockchainTransactionDto,
  QualificationCycleDto,
  QualificationCycleType,
} from '../../types/api.js';

export function TrainingWorkflowPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [applicants, setApplicants] = useState<ApplicantDto[]>([]);
  const [cycles, setCycles] = useState<QualificationCycleDto[]>([]);

  const [applicantId, setApplicantId] = useState('');
  const [category, setCategory] = useState(2);
  const [cycleType, setCycleType] = useState<QualificationCycleType>('INITIAL');

  const [selectedCycleId, setSelectedCycleId] = useState('');
  const [cancelReason, setCancelReason] = useState('');

  const [txResult, setTxResult] = useState<{
    transaction: BlockchainTransactionDto;
    deduplicated: boolean;
  } | null>(null);
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const startKeyRef = useRef<IdempotencyKeySlot | null>(null);
  const trainKeyRef = useRef<IdempotencyKeySlot | null>(null);
  const cancelKeyRef = useRef<IdempotencyKeySlot | null>(null);

  const loadData = () => {
    Promise.all([apiClient.listApplicants({ limit: 50 }), apiClient.listCycles({ limit: 50 })])
      .then(([a, c]) => {
        setApplicants(a.items);
        setCycles(c.items);
      })
      .catch((err) => {
        setError(
          err instanceof ApiClientError
            ? { code: err.code, message: err.message }
            : { message: 'Failed to load applicants and qualification cycles.' }
        );
      });
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleStartCycle = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const key = resolveOperationIdempotencyKey(
        startKeyRef,
        'cycle-start',
        `${applicantId}|${category}|${cycleType}`
      );
      const res = await apiClient.startCycle({ applicantId, category, cycleType }, key);
      startKeyRef.current = null;
      setTxResult({ transaction: res.transaction, deduplicated: res.deduplicated });
      const fb = getTxToastFeedback(res.transaction, 'Qualification cycle started on-chain.');
      pushToast(fb.message, fb.variant);
      loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? { code: err.code, message: err.message }
          : { message: 'Failed to start cycle.' }
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRecordTraining = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCycleId) return;
    setError(null);
    setBusy(true);
    try {
      const key = resolveOperationIdempotencyKey(trainKeyRef, 'training', selectedCycleId);
      const res = await apiClient.recordTraining(selectedCycleId, key);
      trainKeyRef.current = null;
      setTxResult({ transaction: res.transaction, deduplicated: res.deduplicated });
      const fb = getTxToastFeedback(res.transaction, 'Training completion recorded on-chain.');
      pushToast(fb.message, fb.variant);
      loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? { code: err.code, message: err.message }
          : { message: 'Failed to record training completion.' }
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCancelCycle = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCycleId) return;
    if (!cancelReason.trim()) {
      setError({ code: 'VALIDATION_ERROR', message: 'Cancellation reason cannot be empty.' });
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const trimmedReason = cancelReason.trim();
      const key = resolveOperationIdempotencyKey(
        cancelKeyRef,
        'cancel-cycle',
        `${selectedCycleId}|${trimmedReason}`
      );
      const res = await apiClient.cancelCycle(selectedCycleId, trimmedReason, key);
      cancelKeyRef.current = null;
      setTxResult({ transaction: res.transaction, deduplicated: res.deduplicated });
      const fb = getTxToastFeedback(res.transaction, 'Qualification cycle cancelled on-chain.');
      pushToast(fb.message, fb.variant);
      setCancelReason('');
      loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? { code: err.code, message: err.message }
          : { message: 'Failed to cancel cycle.' }
      );
    } finally {
      setBusy(false);
    }
  };

  const isAuthority = user?.role === 'LICENSING_AUTHORITY';
  const isSchool = user?.role === 'DRIVING_SCHOOL';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Training & Qualification Cycles</h1>
        <p className="mt-1 text-sm text-slate-500">
          Licensing Authority starts/cancels cycles; Driving School records training completion.
        </p>
      </div>

      {error ? (
        <ErrorBanner code={error.code} message={error.message} onDismiss={() => setError(null)} />
      ) : null}

      {txResult ? (
        <TxStatusCard
          transaction={txResult.transaction}
          deduplicated={txResult.deduplicated}
          onTransactionUpdate={(updated) => {
            setTxResult((prev) => (prev ? { ...prev, transaction: updated } : null));
            if (isTerminalTxStatus(updated.status)) {
              const fb = getTxToastFeedback(updated, `${updated.action} confirmed on-chain.`);
              pushToast(fb.message, fb.variant);
              loadData();
            }
          }}
        />
      ) : null}

      {isAuthority ? (
        <form
          onSubmit={handleStartCycle}
          className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:grid-cols-3"
        >
          <div className="sm:col-span-3">
            <h2 className="text-base font-semibold text-slate-900">Start Qualification Cycle</h2>
          </div>

          <FormField label="Applicant" htmlFor="appSelect" required>
            <select
              id="appSelect"
              required
              value={applicantId}
              onChange={(e) => setApplicantId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Select applicant...</option>
              {applicants.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.fullName} ({a.nationalIdNumber})
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="Category (1-6)" htmlFor="catInput" required>
            <input
              id="catInput"
              type="number"
              min={1}
              max={6}
              required
              value={category}
              onChange={(e) => setCategory(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </FormField>

          <FormField label="Cycle Type" htmlFor="typeSelect" required>
            <select
              id="typeSelect"
              value={cycleType}
              onChange={(e) => setCycleType(e.target.value as QualificationCycleType)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="INITIAL">INITIAL</option>
            </select>
          </FormField>

          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? 'Submitting...' : 'Start Cycle'}
            </button>
          </div>
        </form>
      ) : null}

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="text-base font-semibold text-slate-900">
          {isSchool ? 'Record Training Completion' : 'Cancel Unissued Cycle'}
        </h2>
        <div className="mt-3 space-y-4">
          <FormField label="Select Active Cycle" htmlFor="cycleSelect" required>
            <select
              id="cycleSelect"
              value={selectedCycleId}
              onChange={(e) => setSelectedCycleId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Choose cycle...</option>
              {cycles
                .filter((c) => c.status === 'IN_PROGRESS')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    Cycle #{c.cycleNumber} · Cat {c.category} ({c.cycleType}) · Training:{' '}
                    {c.trainingCompleted ? 'Done' : 'Pending'}
                  </option>
                ))}
            </select>
          </FormField>

          {isSchool ? (
            <button
              type="button"
              disabled={busy || !selectedCycleId}
              onClick={handleRecordTraining}
              className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? 'Recording...' : 'Record Training Completion'}
            </button>
          ) : null}

          {isAuthority ? (
            <form onSubmit={handleCancelCycle} className="space-y-3">
              <FormField
                label="Cancellation Reason (non-PII, 1-256 bytes)"
                htmlFor="cancelReason"
                required
              >
                <input
                  id="cancelReason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Incorrect license category entered"
                  maxLength={256}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </FormField>
              <button
                type="submit"
                disabled={busy || !selectedCycleId}
                className="rounded-lg bg-rose-600 px-5 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busy ? 'Cancelling...' : 'Cancel Qualification Cycle'}
              </button>
            </form>
          ) : null}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h3 className="mb-3 text-sm font-semibold text-slate-900">All Qualification Cycles</h3>
        <div className="space-y-2">
          {cycles.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
            >
              <div>
                <span className="font-semibold">Cycle #{c.cycleNumber}</span> · Cat {c.category} ·{' '}
                {c.cycleType}
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge
                  status={c.trainingCompleted ? 'TRAINED' : 'NO_TRAINING'}
                  tone={c.trainingCompleted ? 'green' : 'amber'}
                />
                <StatusBadge status={c.examResult} />
                <StatusBadge status={c.status} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
