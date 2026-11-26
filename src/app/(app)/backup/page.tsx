import { requireUser } from '@/lib/auth';

export default async function Backup() {
  await requireUser('admin');
  return <div className="card max-w-md"><h1 className="mb-2 font-bold">Backup</h1>
    <p className="mb-3 text-sm opacity-70">Downloads a versioned JSON export with record counts and a SHA-256 checksum.</p>
    <a className="btn" href="/api/backup">Download backup</a></div>;
}
