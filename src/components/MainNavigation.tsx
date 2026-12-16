'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

type NavigationLink = { href: string; label: string };

export default function MainNavigation({ links }: { links: NavigationLink[] }) {
  const pathname = usePathname();

  return (
    <nav className="main-nav" aria-label="Main navigation">
      {links.map(({ href, label }) => {
        const current = pathname === href || pathname.startsWith(`${href}/`);
        return <Link key={href} href={href} aria-current={current ? 'page' : undefined}>{label}</Link>;
      })}
    </nav>
  );
}
