import { createBrowserRouter, Navigate } from 'react-router-dom';
import { ProtectedRoute, PublicOnlyRoute } from '@/components/auth/protected-route';
import { MainLayout } from '../layouts/MainLayout';
import { AttendancePage } from '../pages/AttendancePage';
import { EmployeesPage } from '../pages/EmployeesPage';
import { LeaveRequestsPage } from '../pages/LeaveRequestsPage';
import { LoginPage } from '../pages/login';
import { NotFoundPage } from '../pages/NotFoundPage';
import { OverviewPage } from '../pages/OverviewPage';
import { ReportsPage } from '../pages/ReportsPage';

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
            path: 'attendance',
            element: <Navigate to="/today-leaves" replace />,
          },
          {
            path: 'reports',
            element: <ReportsPage />,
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
