import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext.js';
import { ProtectedRoute } from './auth/ProtectedRoute.js';
import { RoleRoute } from './auth/RoleRoute.js';
import { ToastProvider } from './components/Toast.js';
import { AppShell } from './layouts/AppShell.js';
import { AuthLayout } from './layouts/AuthLayout.js';
import { PublicLayout } from './layouts/PublicLayout.js';
import { LoginPage } from './pages/LoginPage.js';
import { AdminDashboard } from './pages/dashboards/AdminDashboard.js';
import { DriverDashboard } from './pages/dashboards/DriverDashboard.js';
import { DrivingSchoolDashboard } from './pages/dashboards/DrivingSchoolDashboard.js';
import { ExaminerDashboard } from './pages/dashboards/ExaminerDashboard.js';
import { LicensingAuthorityDashboard } from './pages/dashboards/LicensingAuthorityDashboard.js';
import { VerifierDashboard } from './pages/dashboards/VerifierDashboard.js';
import { DigitalLicensePage } from './pages/license/DigitalLicensePage.js';
import { PublicVerifyPage } from './pages/verify/PublicVerifyPage.js';
import { ApplicantRegistrationPage } from './pages/workflows/ApplicantRegistrationPage.js';
import { ExamWorkflowPage } from './pages/workflows/ExamWorkflowPage.js';
import { IssueLicensePage } from './pages/workflows/IssueLicensePage.js';
import { LicenseStatusPage } from './pages/workflows/LicenseStatusPage.js';
import { RenewReapplyPage } from './pages/workflows/RenewReapplyPage.js';
import { TrainingWorkflowPage } from './pages/workflows/TrainingWorkflowPage.js';
import { TransactionsPage } from './pages/workflows/TransactionsPage.js';

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Public verification routes */}
            <Route element={<PublicLayout />}>
              <Route path="/verify" element={<PublicVerifyPage />} />
              <Route path="/verify/:licenseId" element={<PublicVerifyPage />} />
            </Route>

            {/* Auth routes */}
            <Route element={<AuthLayout />}>
              <Route path="/login" element={<LoginPage />} />
            </Route>

            {/* Authenticated routes */}
            <Route element={<ProtectedRoute />}>
              <Route element={<AppShell />}>
                <Route element={<RoleRoute allowedRoles={['ADMINISTRATOR']} />}>
                  <Route path="/dashboard/admin" element={<AdminDashboard />} />
                </Route>
                <Route element={<RoleRoute allowedRoles={['DRIVING_SCHOOL']} />}>
                  <Route path="/dashboard/school" element={<DrivingSchoolDashboard />} />
                </Route>
                <Route element={<RoleRoute allowedRoles={['EXAMINER']} />}>
                  <Route path="/dashboard/examiner" element={<ExaminerDashboard />} />
                </Route>
                <Route element={<RoleRoute allowedRoles={['LICENSING_AUTHORITY']} />}>
                  <Route path="/dashboard/authority" element={<LicensingAuthorityDashboard />} />
                  <Route path="/workflows/applicants" element={<ApplicantRegistrationPage />} />
                  <Route path="/workflows/issue" element={<IssueLicensePage />} />
                  <Route path="/workflows/renew" element={<RenewReapplyPage />} />
                  <Route path="/workflows/status" element={<LicenseStatusPage />} />
                </Route>
                <Route element={<RoleRoute allowedRoles={['LICENSING_AUTHORITY', 'DRIVING_SCHOOL']} />}>
                  <Route path="/workflows/training" element={<TrainingWorkflowPage />} />
                </Route>
                <Route element={<RoleRoute allowedRoles={['EXAMINER']} />}>
                  <Route path="/workflows/exams" element={<ExamWorkflowPage />} />
                </Route>
                <Route element={<RoleRoute allowedRoles={['VERIFIER']} />}>
                  <Route path="/dashboard/verifier" element={<VerifierDashboard />} />
                </Route>
                <Route element={<RoleRoute allowedRoles={['DRIVER']} />}>
                  <Route path="/dashboard/driver" element={<DriverDashboard />} />
                </Route>
                <Route element={<RoleRoute allowedRoles={['DRIVER', 'LICENSING_AUTHORITY', 'VERIFIER']} />}>
                  <Route path="/license" element={<DigitalLicensePage />} />
                  <Route path="/license/:id" element={<DigitalLicensePage />} />
                </Route>
                <Route
                  element={
                    <RoleRoute
                      allowedRoles={[
                        'LICENSING_AUTHORITY',
                        'DRIVING_SCHOOL',
                        'EXAMINER',
                        'VERIFIER',
                      ]}
                    />
                  }
                >
                  <Route path="/workflows/transactions" element={<TransactionsPage />} />
                </Route>
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/verify" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}

export default App;
