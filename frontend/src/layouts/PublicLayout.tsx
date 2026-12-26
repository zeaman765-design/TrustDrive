import { ShieldCheck } from 'lucide-react';
import { Link, Outlet } from 'react-router-dom';
import { getDashboardPathForRole, useAuth } from '../auth/AuthContext.js';

export function PublicLayout() {
  const { user, isLoading } = useAuth();

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-emerald-700 focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5">
          <Link to="/verify" className="flex items-center gap-2 text-slate-900">
            <ShieldCheck className="h-6 w-6 text-emerald-600" />
            <span className="text-lg font-bold tracking-tight">TrustDrive Verify</span>
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <Link to="/verify" className="font-medium text-slate-600 hover:text-slate-900">
              Scanner & Lookup
            </Link>
            {isLoading ? (
              <span
                aria-hidden="true"
                className="inline-block h-8 w-28 rounded-lg bg-slate-100"
              />
            ) : user ? (
              <Link
                to={getDashboardPathForRole(user.role)}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 font-medium text-white hover:bg-emerald-700"
              >
                Back to Dashboard
              </Link>
            ) : (
              <Link
                to="/login"
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 font-medium text-white hover:bg-slate-800"
              >
                Portal Sign In
              </Link>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <Outlet />
      </main>

      <footer className="border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500">
        TrustDrive Prototype — Simulated data only. No personal identity details are exposed on-chain.
      </footer>
    </div>
  );
}
