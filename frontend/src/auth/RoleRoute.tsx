import { Navigate, Outlet } from 'react-router-dom';
import type { UiRole } from '../types/api.js';
import { getDashboardPathForRole, useAuth } from './AuthContext.js';

export function RoleRoute({ allowedRoles }: { allowedRoles: readonly UiRole[] }) {
  const { user } = useAuth();

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={getDashboardPathForRole(user.role)} replace />;
  }

  return <Outlet />;
}
