import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { apiClient } from '../src/api/client.js';
import * as AuthModule from '../src/auth/AuthContext.js';
import { DigitalLicensePage } from '../src/pages/license/DigitalLicensePage.js';
import type { LicenseDto, UiRole } from '../src/types/api.js';

function mockAuth(role: UiRole | null, token: string | null) {
  vi.spyOn(AuthModule, 'useAuth').mockReturnValue({
    user: role
      ? {
          id: 'user-1',
          email: 'test@trustdrive.local',
          fullName: 'Test User',
          role,
          walletAddress: '0x0000000000000000000000000000000000000000',
          organizationName: 'TrustDrive',
          isActive: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }
      : null,
    token,
    isLoading: false,
    isAuthenticated: Boolean(role),
    login: vi.fn(),
    loginDemoRole: vi.fn(),
    logout: vi.fn(),
  });
}

function renderDigitalLicense(initialPath = '/license') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/license" element={<DigitalLicensePage />} />
        <Route path="/license/:id" element={<DigitalLicensePage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('DigitalLicensePage', () => {
  it('displays clearly labeled sample data for DRIVER demo sessions without calling backend', () => {
    mockAuth('DRIVER', null);
    const listSpy = vi.spyOn(apiClient, 'listLicenses');

    renderDigitalLicense('/license');

    expect(
      screen.getByText(/Showing simulated sample digital license card/i)
    ).toBeInTheDocument();
    expect(screen.getByText('TD-TEST-2026-0002')).toBeInTheDocument();
    expect(listSpy).not.toHaveBeenCalled();
  });

  it('prevents demo sessions from treating arbitrary :id routes as real authenticated licenses', () => {
    mockAuth('ADMINISTRATOR', null);
    const getByIdSpy = vi.spyOn(apiClient, 'getLicenseById');

    renderDigitalLicense('/license/8c7c8f58-4a4e-4c53-9daa-ae613f52991f');

    expect(
      screen.getByText(/Demo\/unauthenticated sessions cannot fetch private license records/i)
    ).toBeInTheDocument();
    expect(getByIdSpy).not.toHaveBeenCalled();
  });

  it('loads and displays real backend license records for authenticated institutional sessions', async () => {
    mockAuth('LICENSING_AUTHORITY', 'jwt-token-123');
    const realLicense: LicenseDto = {
      id: '8c7c8f58-4a4e-4c53-9daa-ae613f52991f',
      onChainLicenseId:
        '0x51c5199e60b21d0b395bc01048ba2d73993313e29df7f575aeb3db55478d1912',
      licenseNumber: 'TD-C2-2026-EE0F44E2',
      applicantId: 'app-1',
      cycleId: 'cyc-1',
      previousLicenseId: null,
      category: 2,
      status: 'ACTIVE',
      metadataHash: '0x' + 'aa'.repeat(32),
      verificationHash: '0x' + 'bb'.repeat(32),
      issuerAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
      issuedByUserId: 'auth-1',
      issuedAt: '2026-12-26T17:43:36.000Z',
      expiresAt: '2028-12-26T23:59:59.000Z',
      suspendedAt: null,
      revokedAt: null,
      createdAt: '2026-12-26T17:43:36.000Z',
      updatedAt: '2026-12-26T17:43:36.000Z',
    };

    const listSpy = vi.spyOn(apiClient, 'listLicenses').mockResolvedValue({
      items: [realLicense],
      total: 1,
      page: 1,
      limit: 25,
    });

    renderDigitalLicense('/license');

    await waitFor(() => {
      expect(screen.getAllByText('TD-C2-2026-EE0F44E2').length).toBeGreaterThan(0);
    });
    expect(listSpy).toHaveBeenCalledWith({ limit: 25 });
    expect(
      screen.queryByText(/Showing simulated sample digital license card/i)
    ).not.toBeInTheDocument();
  });
});
