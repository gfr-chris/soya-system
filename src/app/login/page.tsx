import { signIn } from '@/features/auth/actions';
import SubmitButton from '@/components/SubmitButton';

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto mt-24 max-w-sm card">
      <h1 className="mb-4 text-xl font-bold">Soya System Manager</h1>
      <form action={signIn} className="grid gap-3">
        <input className="inp" name="email" type="email" placeholder="Email" required autoComplete="username" />
        <input className="inp" name="password" type="password" placeholder="Password" required autoComplete="current-password" />
        {error && <p role="alert" className="text-sm text-red-400">{error === 'inactive' ? 'Account inactive.' : 'Invalid email or password.'}</p>}
        <SubmitButton pendingText="Signing in…">Sign in</SubmitButton>
      </form>
    </main>
  );
}
