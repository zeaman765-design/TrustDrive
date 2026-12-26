import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  LogOut,
  Menu,
  QrCode,
  ShieldCheck,
  UserPlus,
  FileCheck2,
  ClipboardCheck,
  Award,
  RefreshCw,
  Ban,
  Activity,
  X,
} from 'lucide-react';
import { getDashboardPathForRole, useAuth } from '../auth/AuthContext.js';
import type { UiRole } from '../types/api.js';
import { StatusBadge } from '../components/StatusBadge.js';

interface NavItem {
  to: string;
  label: string;
  roles: readonly UiRole[];
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    to: '/workflows/applicants',
    label: 'Applicant Registration',
    roles: ['LICENSING_AUTHORITY'],
    icon: UserPlus,
  },
  {
    to: '/workflows/training',
    label: 'Training & Cycles',
    roles: ['LICENSING_AUTHORITY', 'DRIVING_SCHOOL'],
    icon: FileCheck2,
  },
  {
    to: '/workflows/exams',
    label: 'Exam Results',
    roles: ['EXAMINER'],
    icon: ClipboardCheck,
  },
  {
    to: '/workflows/issue',
    label: 'Issue License',
    roles: ['LICENSING_AUTHORITY'],
    icon: Award,
  },
  {
    to: '/workflows/renew',
    label: 'Renewal & Reapply',
    roles: ['LICENSING_AUTHORITY'],
    icon: RefreshCw,
  },
  {
    to: '/workflows/status',
    label: 'Suspend / Reinstate / Revoke',
    roles: ['LICENSING_AUTHORITY'],
    icon: Ban,
  },
  {
    to: '/workflows/transactions',
    label: 'Transaction Monitor',
    roles: ['LICENSING_AUTHORITY', 'DRIVING_SCHOOL', 'EXAMINER', 'VERIFIER'],
    icon: Activity,
  },
  {
    to: '/license',
    label: 'Digital License & QR',
    roles: ['DRIVER', 'LICENSING_AUTHORITY', 'VERIFIER'],
    icon: QrCode,
  },
  {
    to: '/verify',
    label: 'Public Verification',
    roles: ['ADMINISTRATOR', 'DRIVING_SCHOOL', 'EXAMINER', 'LICENSING_AUTHORITY', 'VERIFIER', 'DRIVER'],
    icon: ShieldCheck,
  },
];

export function AppShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  if (!user) return null;

  const dashboardPath = getDashboardPathForRole(user.role);
  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role));

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-slate-900 px-4 py-5 text-slate-100">
      <div>
        <Link to={dashboardPath} className="flex items-center gap-2.5 px-2 pb-6">
          <ShieldCheck className="h-6 w-6 text-emerald-400" />
          <div>
            <div className="text-base font-bold tracking-tight text-white">TrustDrive</div>
            <div className="text-[11px] text-slate-400">Prototype Licensing</div>
          </div>
        </Link>

        <nav aria-label="Primary Navigation" className="space-y-1">
          <NavLink
            to={dashboardPath}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                isActive
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`
            }
          >
            <LayoutDashboard className="h-4 w-4" />
            <span>Dashboard</span>
          </NavLink>

          {visibleNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    isActive
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-slate-800 pt-4">
        <div className="mb-3 px-2">
          <div className="truncate text-sm font-medium text-white">{user.fullName}</div>
          <div className="truncate text-xs text-slate-400">{user.organizationName}</div>
          <div className="mt-1.5">
            <StatusBadge status={user.role} tone="blue" />
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-emerald-700 focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-white print:hidden"
      >
        Skip to main content
      </a>
      <aside className="hidden w-64 shrink-0 md:block print:hidden">{sidebarContent}</aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 flex md:hidden print:hidden">
          <div className="w-64 shrink-0">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Close navigation"
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      ) : null}

      <div className="flex flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 md:px-6 print:hidden">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 md:hidden"
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <span className="text-sm font-medium text-slate-600">
              TrustDrive Licensing Portal
            </span>
          </div>
          <div className="text-xs text-slate-500">
            Simulated University Prototype · No Government Integration
          </div>
        </header>

        <main id="main-content" className="flex-1 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
