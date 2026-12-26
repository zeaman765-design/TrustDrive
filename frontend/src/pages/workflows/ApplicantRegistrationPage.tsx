import { useEffect, useState, type FormEvent } from 'react';
import { apiClient, ApiClientError } from '../../api/client.js';
import { DataTable, type DataTableColumn } from '../../components/DataTable.js';
import { ErrorBanner } from '../../components/ErrorBanner.js';
import { FormField } from '../../components/FormField.js';
import { useToast } from '../../components/Toast.js';
import type { ApplicantDto } from '../../types/api.js';

export function ApplicantRegistrationPage() {
  const { pushToast } = useToast();
  const [applicants, setApplicants] = useState<ApplicantDto[]>([]);
  const [nationalIdNumber, setNationalIdNumber] = useState('');
  const [fullName, setFullName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadApplicants = () => {
    apiClient
      .listApplicants({ limit: 25 })
      .then((res) => setApplicants(res.items))
      .catch((err) => {
        setError(
          err instanceof ApiClientError
            ? { code: err.code, message: err.message }
            : { message: 'Failed to load applicants.' }
        );
      });
  };

  useEffect(() => {
    loadApplicants();
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const created = await apiClient.createApplicant({
        nationalIdNumber: nationalIdNumber.trim(),
        fullName: fullName.trim(),
        dateOfBirth,
        phoneNumber: phoneNumber.trim() || null,
        address: address.trim() || null,
      });
      pushToast(`Registered applicant ${created.fullName}`, 'success');
      setNationalIdNumber('');
      setFullName('');
      setDateOfBirth('');
      setPhoneNumber('');
      setAddress('');
      loadApplicants();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError({ code: err.code, message: err.message });
      } else {
        setError({ message: 'Failed to register applicant.' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const cols: DataTableColumn<ApplicantDto>[] = [
    { key: 'name', header: 'Full Name', render: (a) => <span className="font-medium">{a.fullName}</span> },
    { key: 'nid', header: 'National ID (Sim)', render: (a) => <span className="font-mono text-xs">{a.nationalIdNumber}</span> },
    { key: 'dob', header: 'Date of Birth', render: (a) => new Date(a.dateOfBirth).toLocaleDateString() },
    {
      key: 'onchain',
      header: 'Pseudonymous On-Chain ID',
      render: (a) => <span className="font-mono text-xs">{a.onChainApplicantId.slice(0, 14)}…</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Applicant / Driver Registration</h1>
        <p className="mt-1 text-sm text-slate-500">
          Personal details remain off-chain in PostgreSQL; a CSPRNG bytes32 ID is generated for blockchain attestations.
        </p>
      </div>

      {error ? (
        <ErrorBanner code={error.code} message={error.message} onDismiss={() => setError(null)} />
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:grid-cols-2"
      >
        <FormField label="Simulated National ID" htmlFor="nid" required>
          <input
            id="nid"
            required
            value={nationalIdNumber}
            onChange={(e) => setNationalIdNumber(e.target.value)}
            placeholder="ETH-SIM-2026-0001"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </FormField>

        <FormField label="Full Name" htmlFor="fullName" required>
          <input
            id="fullName"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Abebe Bikila (Sim)"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </FormField>

        <FormField label="Date of Birth" htmlFor="dob" required>
          <input
            id="dob"
            type="date"
            required
            value={dateOfBirth}
            onChange={(e) => setDateOfBirth(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </FormField>

        <FormField label="Phone Number" htmlFor="phone">
          <input
            id="phone"
            value={phoneNumber}
            onChange={(e) => setPhoneNumber(e.target.value)}
            placeholder="+251900000001"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </FormField>

        <div className="sm:col-span-2">
          <FormField label="Address (Off-Chain)" htmlFor="addr">
            <input
              id="addr"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Adama, Oromia (Simulated)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </FormField>
        </div>

        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {submitting ? 'Registering...' : 'Register Applicant'}
          </button>
        </div>
      </form>

      <div className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Registered Applicants</h2>
        <DataTable columns={cols} rows={applicants} rowKey={(a) => a.id} />
      </div>
    </div>
  );
}
