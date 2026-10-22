import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '@/core/auth/AuthProvider';
import { BootstrapPage, LoginPage, NoAccessPage, SetPasswordPage, SetupOwnerPage } from '@/core/auth/AuthPages';
import { AppLayout } from '@/core/layout/AppLayout';
import { useOnline } from '@/core/offline/useOnline';
import { TodayPage } from '@/modules/today/TodayPage';
import { TasksPage } from '@/modules/tasks/TasksPage';
import { ShoppingPage } from '@/modules/shopping/ShoppingPage';
import { FinancePage } from '@/modules/expenses/FinancePage';
import { CalendarPage } from '@/modules/calendar/CalendarPage';
import { ItemPage } from '@/modules/items/ItemPage';
import { HistoryPage } from '@/modules/history/HistoryPage';
import { BinPage } from '@/modules/bin/BinPage';
import { RequestsPage } from '@/modules/bin/RequestsPage';
import { SettingsPage } from '@/modules/settings/SettingsPage';
import { HouseholdAdminPage } from '@/modules/settings/HouseholdAdminPage';
import { PendingPage } from '@/modules/offline/PendingPage';

export function App() {
  const { state } = useAuth();
  const online = useOnline();

  if (state.status === 'loading') return <div className="empty">טוען…</div>;

  return (
    <Routes>
      <Route path="/set-password" element={<SetPasswordPage />} />
      {state.status === 'signed_out' && <Route path="/setup" element={<SetupOwnerPage />} />}
      {state.status === 'signed_out' && (
        <Route path="*" element={online ? <LoginPage /> : <div className="empty">אין חיבור. הכניסה הראשונה דורשת חיבור.</div>} />
      )}
      {state.status === 'bootstrap' && <Route path="*" element={<BootstrapPage />} />}
      {state.status === 'no_access' && <Route path="*" element={<NoAccessPage />} />}
      {state.status === 'ready' && (
        <Route element={<AppLayout />}>
          {/* offline the app opens on the shopping list, the screen that works without reception */}
          <Route index element={online ? <TodayPage /> : <Navigate to="/shopping" replace />} />
          <Route path="tasks" element={<TasksPage />} />
          <Route path="shopping" element={<ShoppingPage />} />
          <Route path="finance" element={<FinancePage />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="item/:id" element={<ItemPage />} />
          <Route path="history" element={<HistoryPage />} />
          <Route path="bin" element={<BinPage />} />
          <Route path="requests" element={<RequestsPage />} />
          <Route path="pending" element={<PendingPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="settings/household" element={<HouseholdAdminPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      )}
    </Routes>
  );
}
