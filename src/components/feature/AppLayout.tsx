import { ReactNode } from 'react';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import SubscriptionBanner from './SubscriptionBanner';
import { useSidebar } from '@/contexts/SidebarContext';

interface AppLayoutProps {
  children: ReactNode;
}

export default function AppLayout({ children }: AppLayoutProps) {
  const { isCollapsed } = useSidebar();

  return (
    <div className="min-h-screen bg-[rgb(var(--page-bg))]">
      <Sidebar />
      <Topbar />
      <main className={`pt-16 min-h-screen min-w-0 overflow-x-hidden transition-[margin] duration-200 ease-out ${isCollapsed ? 'lg:ml-[76px]' : 'lg:ml-64'}`}>
        <div className="min-w-0 max-w-[1600px] mx-auto p-4 sm:p-6 lg:px-8 lg:py-7">
          <SubscriptionBanner scope="app" className="mb-5" />
          {children}
        </div>
      </main>
    </div>
  );
}
