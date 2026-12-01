import type { ComponentType } from 'react';
import type { LucideProps } from 'lucide-react';

export interface NavItem {
  id: string;
  path: string;
  label: string;
  icon: ComponentType<LucideProps>;
  superAdminOnly?: boolean;
}
