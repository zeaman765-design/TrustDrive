import { ShieldCheck } from 'lucide-react';
import { Link, Outlet } from 'react-router-dom';

export function AuthLayout() {
  return (
    <div className="flex min-h-screen flex-col justify-center bg-slate-100 px-4 py-10">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 text-center">
          <Link to="/verify" className="inline-flex items-center gap-2 text-slate-900">
            <ShieldCheck className="h-8 w-8 text-emerald-600" />
            <span className="text-2xl font-bold tracking-tight">TrustDrive</span>
          </Link>
          <p className="mt-1 text-sm text-slate-600">
            Driver Licensing Accountability & Verification Prototype
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <Outlet />
        </div>
        <p className="mt-4 text-center text-xs text-slate-500">
          Simulated university prototype.{' '}
          <Link to="/verify" className="font-medium text-emerald-700 hover:underline">
            Verify a license publicly
          </Link>
        </p>
      </div>
    </div>
  );
}
