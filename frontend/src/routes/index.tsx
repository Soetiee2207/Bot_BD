import { createBrowserRouter, Navigate } from 'react-router-dom';
import {
  ProtectedRoute,
  PublicOnlyRoute,
  SuperAdminRoute,
} from '@/components/auth/protected-route';
import { MainLayout } from '../layouts/MainLayout';
import { AdminUsersPage } from '../pages/AdminUsersPage';
import { AttendancePage } from '../pages/AttendancePage';
import { EmployeesPage } from '../pages/EmployeesPage';
import { LeaveRequestsPage } from '../pages/LeaveRequestsPage';
import { LoginPage } from '../pages/login';
import { NotFoundPage } from '../pages/NotFoundPage';
import { OverviewPage } from '../pages/OverviewPage';
import { ReportsPage } from '../pages/ReportsPage';
import { OvertimePage } from '../pages/OvertimePage';
import { TimesheetsPage } from '../pages/TimesheetsPage';
import { WorkReportsPage } from '../pages/WorkReportsPage';
import { WorkSchedulesPage } from '../pages/WorkSchedulesPage';
import { ZaloBotsPage } from '../pages/ZaloBotsPage';

export const router = createBrowserRouter([
  {
    element: <PublicOnlyRoute />,
    children: [
      {
        path: '/login',
        element: <LoginPage />,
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
            element: <OverviewPage />,
          },
          {
            path: 'employees',
            element: <EmployeesPage />,
          },
          {
            path: 'leave-requests',
            element: <LeaveRequestsPage />,
          },
          {
            path: 'today-leaves',
            element: <AttendancePage />,
          },
          {
            path: 'work-schedules',
            element: <WorkSchedulesPage />,
          },
          {
            path: 'timesheets',
            element: <TimesheetsPage />,
          },
          {
            path: 'work-reports',
            element: <WorkReportsPage />,
          },
          {
            path: 'overtime',
            element: <OvertimePage />,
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
                element: <ReportsPage />,
              },
              {
                path: 'zalo-bots',
                element: <ZaloBotsPage />,
              },
              {
                path: 'admin-users',
                element: <AdminUsersPage />,
              },
            ],
          },
          {
            path: '*',
            element: <NotFoundPage />,
          },
        ],
      },
    ],
  },
]);
