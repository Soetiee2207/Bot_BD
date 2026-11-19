import { useNavigate } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/EmptyState';

export function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <div className="rounded-lg border bg-background p-4">
      <EmptyState
        className="border-0 py-14"
        icon={<Compass className="h-5 w-5" />}
        title="Không tìm thấy trang"
        description="Đường dẫn không tồn tại hoặc đã được thay đổi."
        action={
          <Button size="sm" onClick={() => navigate('/')}>
            Về Tổng quan
          </Button>
        }
      />
    </div>
  );
}
