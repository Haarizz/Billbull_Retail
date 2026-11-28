import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { hasRole } from './auth/roles';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import TenantsPage from './pages/TenantsPage';
import NewTenantPage from './pages/NewTenantPage';
import TenantDetailPage from './pages/TenantDetailPage';
import PlansPage from './pages/PlansPage';
import UsersPage from './pages/UsersPage';
import AuditPage from './pages/AuditPage';
import BackupsPage from './pages/BackupsPage';
import DatabasePage from './pages/DatabasePage';
import LiveClientsPage from './pages/LiveClientsPage';
import ErrorLogsPage from './pages/ErrorLogsPage';
import ErrorDetailPage from './pages/ErrorDetailPage';
import ErrorGuidePage from './pages/ErrorGuidePage';
import SupportPage from './pages/SupportPage';
import AnnouncementsPage from './pages/AnnouncementsPage';
import AccountPage from './pages/AccountPage';
import { Spinner } from './ui/kit';
import Shell from './layout/Shell';

export default function AdminApp() {
  const { user, ready } = useAuth();
  if (!ready) return <Spinner />;
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  if (user.mustChangePassword) {
    return (
      <Shell>
        <AccountPage forced />
      </Shell>
    );
  }
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/tenants" element={<TenantsPage />} />
        <Route path="/tenants/new" element={hasRole(user, 'OPERATOR') ? <NewTenantPage /> : <Navigate to="/tenants" replace />} />
        <Route path="/tenants/:id/*" element={<TenantDetailPage />} />
        <Route path="/live" element={<LiveClientsPage />} />
        <Route path="/errors" element={<ErrorLogsPage />} />
        <Route path="/errors/guide" element={<ErrorGuidePage />} />
        <Route path="/errors/:id" element={<ErrorDetailPage />} />
        <Route path="/database" element={<DatabasePage />} />
        <Route path="/backups" element={<BackupsPage />} />
        <Route path="/support" element={<SupportPage />} />
        <Route path="/announcements" element={<AnnouncementsPage />} />
        <Route path="/plans" element={<PlansPage />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/users" element={hasRole(user, 'OWNER') ? <UsersPage /> : <Navigate to="/" replace />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
