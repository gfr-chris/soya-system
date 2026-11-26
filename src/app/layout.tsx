import './globals.css';
export const metadata = { title: 'Soya System Manager' };
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
