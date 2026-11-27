import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { signOut } from '@/features/auth/actions';
import SubmitButton from '@/components/SubmitButton';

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
          <span className="brand-mark">SOY</span><span><strong>Soya System</strong><small>Manager</small></span>
        </Link>
        <nav className="main-nav" aria-label="Main navigation">
          {links.filter(([, , a]) => admin || !a).map(([h, t]) => <Link key={h} href={h}>{t}</Link>)}
        </nav>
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
