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
import type {
  BlockchainTransactionDto,
  LicenseDto,
  QualificationCycleDto,
} from '../../types/api.js';

export function RenewReapplyPage() {
  const { pushToast } = useToast();
  const [licenses, setLicenses] = useState<LicenseDto[]>([]);
  const [cycles, setCycles] = useState<QualificationCycleDto[]>([]);

  const [priorLicenseId, setPriorLicenseId] = useState('');
  const [renewalCycleId, setRenewalCycleId] = useState('');
  const [expiresAt, setExpiresAt] = useState(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 2);
    return d.toISOString().slice(0, 10);
  });

  const [txResult, setTxResult] = useState<{
    transaction: BlockchainTransactionDto;
    deduplicated: boolean;
  } | null>(null);
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const startKeyRef = useRef<IdempotencyKeySlot | null>(null);
  const renewKeyRef = useRef<IdempotencyKeySlot | null>(null);

  const loadData = () => {
    Promise.all([apiClient.listLicenses({ limit: 50 }), apiClient.listCycles({ limit: 50 })])
      .then(([l, c]) => {
        setLicenses(l.items);
        setCycles(c.items);
      })
      .catch((err) => {
        setError(
          err instanceof ApiClientError
            ? { code: err.code, message: err.message }
            : { message: 'Failed to load licenses and qualification cycles.' }
        );
      });
  };

  useEffect(() => {
    loadData();
  }, []);

  const selectedLicense = licenses.find((l) => l.id === priorLicenseId) ?? null;

  const handleStartFollowupCycle = async (cycleType: 'RENEWAL' | 'REAPPLICATION') => {
    if (!selectedLicense) return;
    setError(null);
    setBusy(true);
    try {
      const key = resolveOperationIdempotencyKey(
        startKeyRef,
        `start-${cycleType.toLowerCase()}`,
        `${selectedLicense.id}|${cycleType}`
      );
      const res = await apiClient.startCycle(
        {
          applicantId: selectedLicense.applicantId,
          category: selectedLicense.category,
          cycleType,
          priorLicenseId: selectedLicense.id,
        },
        key
      );
      startKeyRef.current = null;
      setTxResult({ transaction: res.transaction, deduplicated: res.deduplicated });
      const fb = getTxToastFeedback(
        res.transaction,
        `${cycleType} cycle started on-chain. Complete training & exam next.`
      );
      pushToast(fb.message, fb.variant);
      loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? { code: err.code, message: err.message }
          : { message: `Failed to start ${cycleType} cycle.` }
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRenewSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!priorLicenseId) return;
    setError(null);
    setBusy(true);
    try {
      const key = resolveOperationIdempotencyKey(
        renewKeyRef,
        'renew',
        `${priorLicenseId}|${renewalCycleId}|${expiresAt}`
      );
      const res = await apiClient.renewLicense(
        priorLicenseId,
        {
          expiresAt: new Date(`${expiresAt}T23:59:59.000Z`).toISOString(),
          cycleId: renewalCycleId || undefined,
        },
        key
      );
      renewKeyRef.current = null;
      setTxResult({ transaction: res.transaction, deduplicated: res.deduplicated });
      const fb = getTxToastFeedback(
        res.transaction,
        `New license ${res.license.licenseNumber} issued on-chain.`,
        `New license ${res.license.licenseNumber} created (${res.transaction.status}). Waiting for confirmation...`
      );
      pushToast(fb.message, fb.variant);
      loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? { code: err.code, message: err.message }
          : { message: 'Failed to renew license.' }
      );
    } finally {
      setBusy(false);
    }
  };

  const readyRenewalCycles = cycles.filter(
    (c) =>
      c.status === 'IN_PROGRESS' &&
      (c.cycleType === 'RENEWAL' || c.cycleType === 'REAPPLICATION') &&
      c.trainingCompleted &&
      c.examResult === 'PASSED'
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">License Renewal & Reapplication</h1>
        <p className="mt-1 text-sm text-slate-500">
          Expired licenses require a RENEWAL cycle; permanently REVOKED licenses require an approved REAPPLICATION cycle.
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

      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="text-base font-semibold text-slate-900">
          Step 1: Start Renewal or Reapplication Cycle
        </h2>

        <FormField label="Prior License" htmlFor="priorLic" required>
          <select
            id="priorLic"
            value={priorLicenseId}
            onChange={(e) => setPriorLicenseId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Select existing license...</option>
            {licenses.map((l) => (
              <option key={l.id} value={l.id}>
                {l.licenseNumber} · Cat {l.category} · Status: {l.status}
              </option>
            ))}
          </select>
        </FormField>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || !selectedLicense}
            onClick={() => handleStartFollowupCycle('RENEWAL')}
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            Start Renewal Cycle (Expired)
          </button>
          <button
            type="button"
            disabled={busy || !selectedLicense}
            onClick={() => handleStartFollowupCycle('REAPPLICATION')}
            className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            Approve Reapplication (Revoked)
          </button>
        </div>
      </div>

      <form
        onSubmit={handleRenewSubmit}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <h2 className="text-base font-semibold text-slate-900">
          Step 2: Issue Renewed / Reapplied License
        </h2>

        <FormField label="Completed Renewal / Reapplication Cycle" htmlFor="renCycle">
          <select
            id="renCycle"
            value={renewalCycleId}
            onChange={(e) => setRenewalCycleId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Auto-detect or choose cycle...</option>
            {readyRenewalCycles.map((c) => (
              <option key={c.id} value={c.id}>
                Cycle #{c.cycleNumber} · Cat {c.category} ({c.cycleType})
              </option>
            ))}
          </select>
        </FormField>

        <FormField label="New Expiration Date" htmlFor="newExp" required>
          <input
            id="newExp"
            type="date"
            required
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </FormField>

        <button
          type="submit"
          disabled={busy || !priorLicenseId}
          className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {busy ? 'Issuing...' : 'Issue Renewed / Reapplied License'}
        </button>
      </form>
    </div>
  );
}
