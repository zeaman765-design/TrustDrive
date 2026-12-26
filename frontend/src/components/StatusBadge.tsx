import type { ReactNode } from 'react';

type BadgeTone = 'green' | 'amber' | 'red' | 'blue' | 'slate';

const TONE_CLASSES: Record<BadgeTone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  red: 'bg-rose-50 text-rose-700 ring-rose-600/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  slate: 'bg-slate-100 text-slate-700 ring-slate-600/20',
};

function inferTone(status: string): BadgeTone {
  const s = status.toUpperCase();
  if (s === 'ACTIVE' || s === 'CONFIRMED' || s === 'PASSED' || s === 'ISSUED') {
    return 'green';
  }
  if (
    s === 'PENDING' ||
    s === 'BROADCAST' ||
    s === 'MINED' ||
    s === 'IN_PROGRESS' ||
    s === 'SUSPENDED' ||
    s === 'EXPIRED'
  ) {
    return 'amber';
  }
  if (s === 'REVOKED' || s === 'FAILED' || s === 'DROPPED' || s === 'CANCELLED' || s === 'NOT_FOUND') {
    return 'red';
  }
  if (s === 'INITIAL' || s === 'RENEWAL' || s === 'REAPPLICATION') {
    return 'blue';
  }
  return 'slate';
}

export function StatusBadge({
  status,
  tone,
  children,
}: {
  status: string;
  tone?: BadgeTone;
  children?: ReactNode;
}) {
  const resolved = tone ?? inferTone(status);
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${TONE_CLASSES[resolved]}`}
    >
      {children ?? status}
    </span>
  );
}
