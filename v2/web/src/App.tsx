import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './core/context/AuthContext';
import { CompanyProvider, useCompany } from './core/context/CompanyContext';
import { DomainProvider } from './core/context/DomainContext';
import { GeoLookupProvider } from './core/context/GeoLookupContext';
import { NotificationsProvider } from './core/context/NotificationsContext';
import { RealtimeProvider } from './core/context/RealtimeContext';
import { getDefaultHomeRoute, hasAnyRole } from './core/utils/permissions';
import { AppShell } from './layout/AppShell';
import { CallingTimeModal } from './layout/components/CallingTimeModal';
import { AnnouncementsPage } from './features/announcements/AnnouncementsPage';
import { LoginPage } from './features/auth/LoginPage';
import { GoogleReturnPage } from './features/calendar/GoogleReturnPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { DirectoryPage } from './features/directory/DirectoryPage';
import { EmailsPage } from './features/emails/EmailsPage';
import { InboxPage } from './features/inbox/InboxPage';
import { LeadDistributionsPage } from './features/leads/LeadDistributionsPage';
import { LeadsPage } from './features/leads/LeadsPage';
import { NotFoundPage } from './features/not-found/NotFoundPage';
import { NotificationsPage } from './features/notifications/NotificationsPage';
import { OrderDetailPage } from './features/orders/OrderDetailPage';
import { OrdersPage } from './features/orders/OrdersPage';
import { OrderWizardPage } from './features/orders/OrderWizardPage';
import { PasswordsPage } from './features/passwords/PasswordsPage';
import { PerformancePage } from './features/performance/PerformancePage';
import { ServiceReportsPage } from './features/service-reports/ServiceReportsPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { TasksPage } from './features/tasks/TasksPage';
import { SubscribersMapPage } from './features/subscribers-map/SubscribersMapPage';
import { TeamChatPage } from './features/team-chat/TeamChatPage';
import { DriveReturnPage } from './features/files/drive/DriveReturnPage';
import { FilesHome } from './features/files/FilesHome';

function ProtectedRoute({
  children,
  allowedRoles,
}: {
  children: React.ReactNode;
  allowedRoles?: string[];
}) {
  const { isLoggedIn, user } = useAuth();
  const { ready } = useCompany();
  if (!isLoggedIn) {
    return <Navigate to="/login" replace />;
  }
  // Amounts and phone numbers cannot be shown before the currency and country are known.
  if (!ready) return <div className="empty-box">جاري التحميل...</div>;
  if (allowedRoles && !hasAnyRole(user?.role, allowedRoles)) {
    return <Navigate to={getDefaultHomeRoute(user?.role)} replace />;
  }
  return <>{children}</>;
}

function GuestOnlyRoute({ children }: { children: React.ReactNode }) {
  const { isLoggedIn } = useAuth();
  if (isLoggedIn) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <CompanyProvider>
      <DomainProvider>
        <NotificationsProvider>
          <BrowserRouter>
            <RealtimeProvider>
              <GeoLookupProvider>
                <Routes>
                  <Route
                    path="/login"
                    element={
                      <GuestOnlyRoute>
                        <LoginPage />
                      </GuestOnlyRoute>
                    }
                  />
                  <Route
                    path="/"
                    element={
                      <ProtectedRoute>
                        <AppShell title="لوحة التحكم">
                          <DashboardPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/leads"
                    element={
                      <ProtectedRoute
                        allowedRoles={['admin', 'sales_supervisor', 'supervisor', 'sales_rep']}
                      >
                        <AppShell title="العملاء المحتملون">
                          <LeadsPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/leads/distributions"
                    element={
                      <ProtectedRoute allowedRoles={['admin']}>
                        <AppShell title="توزيع الأرقام">
                          <LeadDistributionsPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/calendar/google"
                    element={
                      <ProtectedRoute allowedRoles={['admin']}>
                        <AppShell title="تقويم جوجل">
                          <GoogleReturnPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/directory/companies"
                    element={
                      <ProtectedRoute
                        allowedRoles={['admin', 'sales_supervisor', 'supervisor', 'sales_rep']}
                      >
                        <AppShell title="دليل الشركات">
                          <DirectoryPage kind="company" />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/directory/individuals"
                    element={
                      <ProtectedRoute
                        allowedRoles={['admin', 'sales_supervisor', 'supervisor', 'sales_rep']}
                      >
                        <AppShell title="دليل الأفراد">
                          <DirectoryPage kind="individual" />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/directory" element={<Navigate to="/directory/companies" replace />} />
                  <Route
                    path="/tasks"
                    element={
                      <ProtectedRoute>
                        <AppShell title="المهام">
                          <TasksPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/emails"
                    element={
                      <ProtectedRoute>
                        <AppShell title="البريد">
                          <EmailsPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/orders"
                    element={
                      <ProtectedRoute>
                        <AppShell title="الطلبات">
                          <OrdersPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/orders/new"
                    element={
                      <ProtectedRoute>
                        <OrderWizardPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/orders/:id"
                    element={
                      <ProtectedRoute>
                        <AppShell title="تفاصيل الطلب">
                          <OrderDetailPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/inbox"
                    element={
                      <ProtectedRoute>
                        <AppShell title="رسائل العملاء">
                          <InboxPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/team-chat"
                    element={
                      <ProtectedRoute>
                        <AppShell title="دردشة الفريق">
                          <TeamChatPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/notifications"
                    element={
                      <ProtectedRoute>
                        <AppShell title="الإشعارات">
                          <NotificationsPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/performance/*"
                    element={
                      <ProtectedRoute
                        allowedRoles={['admin', 'sales_supervisor', 'supervisor']}
                      >
                        <AppShell title="أداء الفريق">
                          <PerformancePage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/service-reports"
                    element={
                      <ProtectedRoute
                        allowedRoles={['admin', 'sales_supervisor', 'supervisor', 'sales_rep']}
                      >
                        <AppShell title="تقارير الخدمات">
                          <ServiceReportsPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/subscribers-map"
                    element={
                      <ProtectedRoute>
                        <AppShell title="خريطة العملاء">
                          <SubscribersMapPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/map" element={<Navigate to="/subscribers-map" replace />} />
                  <Route
                    path="/files"
                    element={
                      <ProtectedRoute>
                        <AppShell title="مدير الملفات">
                          <FilesHome />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/files/google"
                    element={
                      <ProtectedRoute allowedRoles={['admin']}>
                        <AppShell title="Google Drive">
                          <DriveReturnPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/announcements"
                    element={
                      <ProtectedRoute>
                        <AppShell title="إعلانات الإدارة">
                          <AnnouncementsPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/passwords"
                    element={
                      <ProtectedRoute>
                        <AppShell title="كلمات المرور">
                          <PasswordsPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/file-manager" element={<Navigate to="/files" replace />} />
                  <Route
                    path="/settings"
                    element={
                      <ProtectedRoute allowedRoles={['admin']}>
                        <AppShell title="الإعدادات">
                          <SettingsPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="*"
                    element={
                      <ProtectedRoute>
                        <AppShell title="الصفحة غير موجودة">
                          <NotFoundPage />
                        </AppShell>
                      </ProtectedRoute>
                    }
                  />
                </Routes>
                <CallingTimeModal />
              </GeoLookupProvider>
            </RealtimeProvider>
          </BrowserRouter>
        </NotificationsProvider>
      </DomainProvider>
      </CompanyProvider>
    </AuthProvider>
  );
}

export default App;
