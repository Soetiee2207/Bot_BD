import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { useAuth } from '@/hooks/use-auth';

export function ProtectedRoute() {
  const { status, user, sessionError, refreshSession } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
        <div className="w-full max-w-sm">
          <LoadingState rows={3} />
        </div>
      </div>
    );
  }

  if (sessionError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
        <div className="w-full max-w-md bg-background rounded-lg">
          <ErrorState
            title="Không thể xác thực phiên làm việc"
            message={sessionError}
            onRetry={() => void refreshSession()}
          />
        </div>
      </div>
    );
  }

  if (status !== 'authenticated' || !user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <Outlet />;
}

export function PublicOnlyRoute() {
  const { status, user } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
        <div className="w-full max-w-sm">
          <LoadingState rows={3} />
        </div>
      </div>
    );
  }

  if (status === 'authenticated' && user) {
    const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
    const redirectTo = from && from !== '/login' ? from : '/';
    return <Navigate to={redirectTo} replace />;
  }

  return <Outlet />;
}

export function SuperAdminRoute() {
  const { user } = useAuth();
  if (!user || user.role !== 'SUPER_ADMIN') {
    return <Navigate to="/" replace />;
  }
  return <Outlet />;
}
