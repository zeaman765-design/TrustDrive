import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  apiClient,
  ApiClientError,
  resolveOperationIdempotencyKey,
  type IdempotencyKeySlot,
} from '../../api/client.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { FormField } from '../../components/FormField.js';
import { useToast } from '../../components/Toast.js';
import { TxStatusCard, getTxToastFeedback, isTerminalTxStatus } from '../../components/TxStatusCard.js';
import type { BlockchainTransactionDto, QualificationCycleDto } from '../../types/api.js';

export function ExamWorkflowPage() {
  const { pushToast } = useToast();
  const [cycles, setCycles] = useState<QualificationCycleDto[]>([]);
  const [cycleId, setCycleId] = useState('');
  const [result, setResult] = useState<'PASSED' | 'FAILED'>('PASSED');
  const [txResult, setTxResult] = useState<{
    transaction: BlockchainTransactionDto;
    deduplicated: boolean;
  } | null>(null);
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const examKeyRef = useRef<IdempotencyKeySlot | null>(null);

  const loadCycles = () => {
    apiClient
      .listCycles({ limit: 50, status: 'IN_PROGRESS' })
      .then((res) => setCycles(res.items.filter((c) => c.trainingCompleted && c.examResult !== 'PASSED')))
      .catch((err) => {
        setError(
          err instanceof ApiClientError
            ? { code: err.code, message: err.message }
            : { message: 'Failed to load eligible qualification cycles.' }
        );
      });
  };

  useEffect(() => {
    loadCycles();
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!cycleId) return;
    setError(null);
    setBusy(true);
    try {
      const key = resolveOperationIdempotencyKey(examKeyRef, 'exam', `${cycleId}|${result}`);
      const res = await apiClient.recordExam(cycleId, result, key);
      examKeyRef.current = null;
      setTxResult({ transaction: res.transaction, deduplicated: res.deduplicated });
      const fb = getTxToastFeedback(res.transaction, `Examination result (${result}) confirmed on-chain.`);
      pushToast(fb.message, fb.variant);
      loadCycles();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? { code: err.code, message: err.message }
          : { message: 'Failed to record exam result.' }
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Record Examination Result</h1>
        <p className="mt-1 text-sm text-slate-500">
          Only trained applicants can be examined. Failed attempts may retake; PASSED results are immutable.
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
              const fb = getTxToastFeedback(updated, `Examination result (${result}) confirmed on-chain.`);
              pushToast(fb.message, fb.variant);
              loadCycles();
            }
          }}
        />
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <FormField label="Eligible Qualification Cycle" htmlFor="examCycle" required>
          <select
            id="examCycle"
            required
            value={cycleId}
            onChange={(e) => setCycleId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Select trained cycle...</option>
            {cycles.map((c) => (
              <option key={c.id} value={c.id}>
                Cycle #{c.cycleNumber} · Cat {c.category} ({c.cycleType}) · Current: {c.examResult}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label="Examination Outcome" htmlFor="examResult" required>
          <select
            id="examResult"
            value={result}
            onChange={(e) => setResult(e.target.value as 'PASSED' | 'FAILED')}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="PASSED">PASSED</option>
            <option value="FAILED">FAILED</option>
          </select>
        </FormField>

        <button
          type="submit"
          disabled={busy || !cycleId}
          className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {busy ? 'Submitting...' : 'Submit Exam Result'}
        </button>
      </form>
    </div>
  );
}
