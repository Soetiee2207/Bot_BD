import { useCallback, useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { toast } from 'sonner';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { TooltipProvider } from '@/components/ui/tooltip';
import { RealtimeProvider } from '@/contexts/RealtimeContext';
import { normalizeApiError } from '@/services/api.client';
import { backupService, type PublicTunnelStatus } from '@/services/backup.service';
import { Header } from './Header';
import { Sidebar, SidebarContent } from './Sidebar';

export function MainLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [driveFolderUrl, setDriveFolderUrl] = useState<string | null>(null);
  const [publicLink, setPublicLink] = useState<PublicTunnelStatus | null>(null);
  const [publicLinkLoading, setPublicLinkLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void backupService
      .getDriveLink()
      .then((res) => {
        if (!cancelled) setDriveFolderUrl(res.googleDriveFolderUrl);
      })
      .catch(() => {
        // Non-critical if Drive is not configured
      });
    void backupService
      .getPublicLinkStatus()
      .then((res) => {
        if (!cancelled) setPublicLink(res);
      })
      .catch(() => {
        // Non-critical
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCopyPublicLink = useCallback(async (url?: string | null) => {
    const target = url ?? publicLink?.publicUrl;
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target);
      toast.success('Đã sao chép Public Link!');
    } catch {
      toast.info(`Public Link: ${target}`);
    }
  }, [publicLink?.publicUrl]);

  const handleStartPublicLink = useCallback(async () => {
    if (publicLinkLoading) return;
    setPublicLinkLoading(true);
    try {
      const status = await backupService.startPublicLink();
      setPublicLink(status);
      if (status.publicUrl) {
        try {
          await navigator.clipboard.writeText(status.publicUrl);
          toast.success('Đã tạo và sao chép Public Link!');
        } catch {
          toast.success(`Đã tạo Public Link: ${status.publicUrl}`);
        }
      }
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setPublicLinkLoading(false);
    }
  }, [publicLinkLoading]);

  const handleStopPublicLink = useCallback(async () => {
    if (publicLinkLoading) return;
    setPublicLinkLoading(true);
    try {
      const status = await backupService.stopPublicLink();
      setPublicLink(status);
      toast.success('Đã tắt Public Link.');
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setPublicLinkLoading(false);
    }
  }, [publicLinkLoading]);

  return (
    <TooltipProvider>
      <RealtimeProvider>
      <div className="flex min-h-screen w-full bg-background text-foreground">
        {/* Desktop Sidebar */}
        <Sidebar
          collapsed={collapsed}
          driveFolderUrl={driveFolderUrl}
          publicLink={publicLink}
          publicLinkLoading={publicLinkLoading}
          onStartPublicLink={() => void handleStartPublicLink()}
          onStopPublicLink={() => void handleStopPublicLink()}
          onCopyPublicLink={() => void handleCopyPublicLink()}
        />

        {/* Mobile/Tablet Sidebar Sheet */}
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="left" className="p-0">
            <SheetTitle className="sr-only">Menu điều hướng</SheetTitle>
            <SheetDescription className="sr-only">
              Danh sách các trang quản lý nhân sự và nghỉ phép
            </SheetDescription>
            <SidebarContent
              onNavigate={() => setMobileOpen(false)}
              driveFolderUrl={driveFolderUrl}
              publicLink={publicLink}
              publicLinkLoading={publicLinkLoading}
              onStartPublicLink={() => void handleStartPublicLink()}
              onStopPublicLink={() => void handleStopPublicLink()}
              onCopyPublicLink={() => void handleCopyPublicLink()}
            />
          </SheetContent>
        </Sheet>

        {/* Main Area */}
        <div className="flex min-w-0 flex-1 flex-col">
          <Header
            onToggleDesktopSidebar={() => setCollapsed((prev) => !prev)}
            onOpenMobileSidebar={() => setMobileOpen(true)}
            driveFolderUrl={driveFolderUrl}
          />
          <main className="flex-1 overflow-x-hidden bg-gradient-to-br from-pink-50/60 via-rose-50/30 to-fuchsia-50/40 p-3 md:p-4">
            <div className="mx-auto max-w-[1600px]">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
      </RealtimeProvider>
    </TooltipProvider>
  );
}
