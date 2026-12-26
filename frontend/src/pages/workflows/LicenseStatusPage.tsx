import { useEffect, useRef, useState } from 'react';
import {
  apiClient,
  ApiClientError,
  resolveOperationIdempotencyKey,
  type IdempotencyKeySlot,
} from '../../api/client.js';
import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { FormField } from '../../components/FormField.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { useToast } from '../../components/Toast.js';
import { TxStatusCard, getTxToastFeedback, isTerminalTxStatus } from '../../components/TxStatusCard.js';
import type { BlockchainTransactionDto, LicenseDto } from '../../types/api.js';

type PendingAction = 'SUSPEND' | 'REINSTATE' | 'REVOKE' | null;

export function LicenseStatusPage() {
  const { pushToast } = useToast();
  const [licenses, setLicenses] = useState<LicenseDto[]>([]);
  const [licenseId, setLicenseId] = useState('');
  const [reason, setReason] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);

  const [txResult, setTxResult] = useState<{
    transaction: BlockchainTransactionDto;
    deduplicated: boolean;
  } | null>(null);
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const statusKeyRef = useRef<IdempotencyKeySlot | null>(null);

  const loadLicenses = () => {
    apiClient
      .listLicenses({ limit: 50 })
      .then((res) => setLicenses(res.items))
      .catch((err) => {
        setError(
          err instanceof ApiClientError
            ? { code: err.code, message: err.message }
            : { message: 'Failed to load licenses.' }
        );
      });
  };

  useEffect(() => {
    loadLicenses();
  }, []);

  const selectedLicense = licenses.find((l) => l.id === licenseId) ?? null;

  const executeAction = async () => {
    if (!licenseId || !pendingAction) return;
    setError(null);
    setBusy(true);
    try {
      const trimmedReason = reason.trim();
      const key = resolveOperationIdempotencyKey(
        statusKeyRef,
        pendingAction.toLowerCase(),
        `${pendingAction}|${licenseId}|${trimmedReason}`
      );
      const res =
        pendingAction === 'SUSPEND'
          ? await apiClient.suspendLicense(licenseId, trimmedReason || undefined, key)
          : pendingAction === 'REINSTATE'
            ? await apiClient.reinstateLicense(licenseId, key)
            : await apiClient.revokeLicense(licenseId, trimmedReason || undefined, key);

      statusKeyRef.current = null;
      setTxResult({ transaction: res.transaction, deduplicated: res.deduplicated });
      const fb = getTxToastFeedback(
        res.transaction,
        `License status updated to ${res.license.status}.`,
        `Status change submitted (${res.transaction.status}). Waiting for on-chain confirmation...`
      );
      pushToast(fb.message, fb.variant);
      setReason('');
      setPendingAction(null);
      loadLicenses();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? { code: err.code, message: err.message }
          : { message: 'Failed to update license status.' }
      );
      setPendingAction(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          License Suspension, Reinstatement & Revocation
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Suspended licenses may be reinstated if unexpired. Revoked licenses are permanent.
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
              loadLicenses();
            }
          }}
        />
      ) : null}

      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <FormField label="Select License" htmlFor="statusLic" required>
          <select
            id="statusLic"
            value={licenseId}
            onChange={(e) => setLicenseId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Choose license...</option>
            {licenses.map((l) => (
              <option key={l.id} value={l.id}>
                {l.licenseNumber} · Cat {l.category} · {l.status}
              </option>
            ))}
          </select>
        </FormField>

        {selectedLicense ? (
          <div className="flex items-center gap-3 rounded-lg bg-slate-50 px-3 py-2 text-xs">
            <span className="font-medium">Current Status:</span>
            <StatusBadge status={selectedLicense.status} />
            <span className="text-slate-500">
              Expires {new Date(selectedLicense.expiresAt).toLocaleDateString()}
            </span>
          </div>
        ) : null}

        <FormField
          label="Administrative Reason (Stored Off-Chain)"
          htmlFor="statusReason"
          hint="Recorded in AuditLog / LicenseStatusHistory"
        >
          <input
            id="statusReason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Traffic violation / administrative resolution"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </FormField>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!licenseId || busy}
            onClick={() => setPendingAction('SUSPEND')}
            className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            Suspend License
          </button>
          <button
            type="button"
            disabled={!licenseId || busy}
            onClick={() => setPendingAction('REINSTATE')}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            Reinstate License
          </button>
          <button
            type="button"
            disabled={!licenseId || busy}
            onClick={() => setPendingAction('REVOKE')}
            className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            Revoke Permanently
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={pendingAction !== null}
        title={
          pendingAction === 'REVOKE'
            ? 'Permanently Revoke License?'
            : pendingAction === 'SUSPEND'
              ? 'Suspend License?'
              : 'Reinstate License?'
        }
        description={
          pendingAction === 'REVOKE'
            ? 'Revocation is permanent on-chain and cannot be undone via reinstatement.'
            : pendingAction === 'SUSPEND'
              ? 'This will mark the license SUSPENDED on-chain until reinstated or revoked.'
              : 'This will reinstate the SUSPENDED license back to ACTIVE if it has not expired.'
        }
        confirmLabel={
          pendingAction === 'REVOKE'
            ? 'Yes, Revoke Permanently'
            : pendingAction === 'SUSPEND'
              ? 'Confirm Suspend'
              : 'Confirm Reinstate'
        }
        destructive={pendingAction === 'REVOKE'}
        isBusy={busy}
        onConfirm={executeAction}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
}
