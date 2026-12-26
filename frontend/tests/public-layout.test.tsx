import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import * as AuthModule from '../src/auth/AuthContext.js';
import { PublicLayout } from '../src/layouts/PublicLayout.js';
import type { UiRole } from '../src/types/api.js';

function renderPublicLayout(role: UiRole | null, isLoading = false) {
  vi.spyOn(AuthModule, 'useAuth').mockReturnValue({
    user: role
      ? {
          id: 'user-1',
          email: 'staff@trustdrive.local',
          fullName: 'Staff User',
          role,
          walletAddress: '0x0000000000000000000000000000000000000000',
          organizationName: 'TrustDrive',
          isActive: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }
      : null,
    token: role ? 'jwt-token' : null,
    isLoading,
    isAuthenticated: Boolean(role),
    login: vi.fn(),
    loginDemoRole: vi.fn(),
    logout: vi.fn(),
  });

  return render(
    <MemoryRouter initialEntries={['/verify']}>
      <Routes>
        <Route element={<PublicLayout />}>
          <Route path="/verify" element={<div>Verify Content</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe('PublicLayout navigation', () => {
  it('shows Portal Sign In for logged-out visitors', () => {
    renderPublicLayout(null, false);
    expect(screen.getByText('TrustDrive Verify')).toBeInTheDocument();
    expect(screen.getByText('Scanner & Lookup')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Portal Sign In' });
    expect(link).toHaveAttribute('href', '/login');
    expect(screen.queryByRole('link', { name: 'Back to Dashboard' })).not.toBeInTheDocument();
  });

  it('avoids displaying Portal Sign In or Back to Dashboard while auth is loading', () => {
    renderPublicLayout(null, true);
    expect(screen.queryByRole('link', { name: 'Portal Sign In' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Back to Dashboard' })).not.toBeInTheDocument();
  });

  it.each([
    ['DRIVING_SCHOOL', '/dashboard/school'],
    ['EXAMINER', '/dashboard/examiner'],
    ['LICENSING_AUTHORITY', '/dashboard/authority'],
    ['VERIFIER', '/dashboard/verifier'],
  ] as const)(
    'shows Back to Dashboard linking to %s for authenticated %s',
    (role, expectedHref) => {
      renderPublicLayout(role, false);
      const link = screen.getByRole('link', { name: 'Back to Dashboard' });
      expect(link).toHaveAttribute('href', expectedHref);
      expect(screen.queryByRole('link', { name: 'Portal Sign In' })).not.toBeInTheDocument();
    }
  );
});
