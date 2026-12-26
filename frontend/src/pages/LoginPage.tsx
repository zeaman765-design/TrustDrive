import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { getDashboardPathForRole, useAuth } from '../auth/AuthContext.js';
import { ApiClientError } from '../api/client.js';
import { ErrorBanner } from '../components/ErrorBanner.js';
import { FormField } from '../components/FormField.js';

export function LoginPage() {
  const { login, loginDemoRole } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await login(email.trim(), password);
      navigate(getDashboardPathForRole(user.role), { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError({ code: err.code, message: err.message });
      } else {
        setError({ message: 'Unable to sign in. Please check your connection.' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoUiView = (role: 'ADMINISTRATOR' | 'DRIVER') => {
    loginDemoRole(role);
    navigate(getDashboardPathForRole(role), { replace: true });
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Sign in to TrustDrive</h1>
        <p className="mt-1 text-xs text-slate-500">
          Use your institutional credentials (Authority, Driving School, Examiner, or Verifier).
        </p>
      </div>

      {error ? (
        <ErrorBanner code={error.code} message={error.message} onDismiss={() => setError(null)} />
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        <FormField label="Email Address" htmlFor="email" required>
          <input
            id="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="authority@trustdrive.local"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
        </FormField>

        <FormField label="Password" htmlFor="password" required>
          <input
            id="password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
        </FormField>

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {submitting ? 'Signing in...' : 'Sign In'}
        </button>
      </form>

      <div className="border-t border-slate-200 pt-4">
        <p className="mb-2 text-xs font-medium text-slate-500">
          UI-Only Portal Views (No Backend Admin Key):
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleDemoUiView('ADMINISTRATOR')}
            className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Admin Overview
          </button>
          <button
            type="button"
            onClick={() => handleDemoUiView('DRIVER')}
            className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Driver Portal
          </button>
        </div>
      </div>
    </div>
  );
}
