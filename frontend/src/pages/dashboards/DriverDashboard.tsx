import { Link } from 'react-router-dom';
import { QrCode, ShieldCheck, FileCheck2 } from 'lucide-react';
import { KpiCard } from '../../components/KpiCard.js';
import { StatusBadge } from '../../components/StatusBadge.js';

export function DriverDashboard() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Driver Portal</h1>
          <p className="mt-1 text-sm text-slate-500">
            View your licensing progress, digital driver&apos;s license, and QR verification code.
          </p>
        </div>
        <Link
          to="/license"
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
        >
          <QrCode className="h-4 w-4" />
          <span>View Digital License</span>
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <KpiCard
          label="License Status"
          value="ACTIVE"
          hint="Simulated holder view"
          icon={<ShieldCheck className="h-4 w-4" />}
        />
        <KpiCard
          label="Qualification Cycle"
          value="ISSUED"
          hint="Training & Exam PASSED"
          icon={<FileCheck2 className="h-4 w-4" />}
        />
        <KpiCard
          label="QR Verification"
          value="Ready"
          hint="Shareable public verification link"
          icon={<QrCode className="h-4 w-4" />}
        />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Qualification Timeline</h2>
            <p className="mt-1 text-xs text-slate-500">
              Each stage is attested on-chain by the responsible institution.
            </p>
          </div>
          <StatusBadge status="ACTIVE" />
        </div>
        <ol className="mt-4 grid gap-3 sm:grid-cols-3">
          <li className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            <div className="font-semibold text-slate-900">1. Driving School</div>
            <div className="mt-1 text-xs text-slate-600">Training completion recorded</div>
          </li>
          <li className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            <div className="font-semibold text-slate-900">2. Examination Board</div>
            <div className="mt-1 text-xs text-slate-600">Practical &amp; theory exam PASSED</div>
          </li>
          <li className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            <div className="font-semibold text-slate-900">3. Licensing Authority</div>
            <div className="mt-1 text-xs text-slate-600">Digital license &amp; QR issued</div>
          </li>
        </ol>
      </div>
    </div>
  );
}
