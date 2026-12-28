import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { signOut } from '@/features/auth/actions';
import SubmitButton from '@/components/SubmitButton';
import MainNavigation from '@/components/MainNavigation';
import BrandMark from '@/components/BrandMark';

const links: [string, string, boolean][] = [
  ['/dashboard', 'Dashboard', false], ['/ledger', 'Ledger', false], ['/customers', 'Customers', false], ['/inventory', 'Inventory', false],
  ['/periods', 'Periods', false], ['/reports', 'Reports', true], ['/backup', 'Backup', true], ['/users', 'Users', true], ['/settings', 'Settings', true], ['/audit', 'Audit', true],
];
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireUser();
  const admin = profile.role !== 'staff';
  return (
    <div className="app-shell">
      <header className="topbar">
        <Link href="/dashboard" className="brand-lockup" aria-label="Soya System Manager home">
          <BrandMark /><span><strong>Soya System</strong><small>Manager</small></span>
        </Link>
        <MainNavigation links={links.filter(([, , a]) => admin || !a).map(([href, label]) => ({ href, label }))} />
        <div className="account-area">
          <span className="user-chip">{profile.display_name} <b>{profile.role}</b></span>
          <form action={signOut}><SubmitButton className="btn sec" pendingText="Signing out…">Sign out</SubmitButton></form>
        </div>
      </header>
      <main className="main-content">{children}</main>
      <footer className="app-footer">SOYA SYSTEM MANAGER <span>•</span> Shared business ledger</footer>
    </div>
  );
}
