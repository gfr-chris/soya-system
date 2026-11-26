import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { signOut } from '@/features/auth/actions';

const links: [string, string, boolean][] = [
  ['/dashboard', 'Dashboard', false], ['/ledger', 'Ledger', false], ['/customers', 'Customers', false], ['/inventory', 'Inventory', false],
  ['/periods', 'Periods', true], ['/reports', 'Reports', true], ['/backup', 'Backup', true], ['/users', 'Users', true], ['/settings', 'Settings', true], ['/audit', 'Audit', true],
];
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireUser();
  const admin = profile.role !== 'staff';
  return (
    <div className="p-4">
      <nav className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        {links.filter(([, , a]) => admin || !a).map(([h, t]) => <Link key={h} href={h} className="underline-offset-4 hover:underline">{t}</Link>)}
        <span className="ml-auto opacity-70">{profile.display_name} ({profile.role})</span>
        <form action={signOut}><button className="btn sec">Sign out</button></form>
      </nav>
      {children}
    </div>
  );
}
