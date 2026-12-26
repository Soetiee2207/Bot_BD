import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import {
  ProtectedRoute,
  PublicOnlyRoute,
  SuperAdminRoute,
} from '@/components/auth/protected-route';
import { LoadingState } from '@/components/common/LoadingState';
import { MainLayout } from '../layouts/MainLayout';

const AdminUsersPage = lazy(() =>
  import('../pages/AdminUsersPage').then((m) => ({ default: m.AdminUsersPage })),
);
const AttendancePage = lazy(() =>
  import('../pages/AttendancePage').then((m) => ({ default: m.AttendancePage })),
);
const EmployeesPage = lazy(() =>
  import('../pages/EmployeesPage').then((m) => ({ default: m.EmployeesPage })),
);
const LeaveLedgerPage = lazy(() =>
  import('../pages/LeaveLedgerPage').then((m) => ({ default: m.LeaveLedgerPage })),
);
const LeaveRequestsPage = lazy(() =>
  import('../pages/LeaveRequestsPage').then((m) => ({ default: m.LeaveRequestsPage })),
);
const LoginPage = lazy(() =>
  import('../pages/login').then((m) => ({ default: m.LoginPage })),
);
const NotFoundPage = lazy(() =>
  import('../pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);
const OverviewPage = lazy(() =>
  import('../pages/OverviewPage').then((m) => ({ default: m.OverviewPage })),
);
const ReportsPage = lazy(() =>
  import('../pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const ShiftRulesPage = lazy(() =>
  import('../pages/ShiftRulesPage').then((m) => ({ default: m.ShiftRulesPage })),
);
const OvertimePage = lazy(() =>
  import('../pages/OvertimePage').then((m) => ({ default: m.OvertimePage })),
);
const TimesheetsPage = lazy(() =>
  import('../pages/TimesheetsPage').then((m) => ({ default: m.TimesheetsPage })),
);
const WorkReportsPage = lazy(() =>
  import('../pages/WorkReportsPage').then((m) => ({ default: m.WorkReportsPage })),
);
const WorkSchedulesPage = lazy(() =>
  import('../pages/WorkSchedulesPage').then((m) => ({ default: m.WorkSchedulesPage })),
);
const ZaloBotsPage = lazy(() =>
  import('../pages/ZaloBotsPage').then((m) => ({ default: m.ZaloBotsPage })),
);

function withSuspense(node: ReactNode, rows = 6) {
  return (
    <Suspense
      fallback={
        <div className="rounded-lg border bg-background p-4">
          <LoadingState rows={rows} />
        </div>
      }
    >
      {node}
    </Suspense>
  );
}

export const router = createBrowserRouter([
  {
    element: <PublicOnlyRoute />,
    children: [
      {
        path: '/login',
        element: withSuspense(<LoginPage />, 4),
      },
    ],
  },
  {
    element: <ProtectedRoute />,
    children: [
      {
        path: '/',
        element: <MainLayout />,
        children: [
          {
            index: true,
            element: withSuspense(<OverviewPage />, 5),
          },
          {
            path: 'employees',
            element: withSuspense(<EmployeesPage />, 8),
          },
          {
            path: 'leave-requests',
            element: withSuspense(<LeaveRequestsPage />, 8),
          },
          {
            path: 'today-leaves',
            element: withSuspense(<AttendancePage />, 6),
          },
          {
            path: 'work-schedules',
            element: withSuspense(<WorkSchedulesPage />, 8),
          },
          {
            path: 'shift-rules',
            element: withSuspense(<ShiftRulesPage />, 8),
          },
          {
            path: 'leave-ledger',
            element: withSuspense(<LeaveLedgerPage />, 8),
          },
          {
            path: 'timesheets',
            element: withSuspense(<TimesheetsPage />, 8),
          },
          {
            path: 'work-reports',
            element: withSuspense(<WorkReportsPage />, 8),
          },
          {
            path: 'overtime',
            element: withSuspense(<OvertimePage />, 8),
          },
          {
            path: 'attendance',
            element: <Navigate to="/today-leaves" replace />,
          },
          {
            element: <SuperAdminRoute />,
            children: [
              {
                path: 'reports',
                element: withSuspense(<ReportsPage />, 6),
              },
              {
                path: 'zalo-bots',
                element: withSuspense(<ZaloBotsPage />, 6),
              },
              {
                path: 'admin-users',
                element: withSuspense(<AdminUsersPage />, 6),
              },
            ],
          },
          {
            path: '*',
            element: withSuspense(<NotFoundPage />, 3),
          },
        ],
      },
    ],
  },
]);
