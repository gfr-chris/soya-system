import { signIn } from '@/features/auth/actions';
import SubmitButton from '@/components/SubmitButton';
import BrandMark from '@/components/BrandMark';

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="login-shell">
      <section className="login-card card">
        <div className="login-brand"><BrandMark /><div><p className="eyebrow">SOYA SYSTEM</p><strong>Manager</strong></div></div>
        <h1>Sign in</h1>
        <p className="muted-copy">Use your assigned account to open the shared ledger.</p>
        <form action={signIn} className="grid gap-3">
          <label className="login-field">Email<input className="inp" name="email" type="email" placeholder="name@company.com" required autoComplete="username" /></label>
          <label className="login-field">Password<input className="inp" name="password" type="password" placeholder="Enter password" required autoComplete="current-password" /></label>
          {error && <p role="alert" className="form-message" >{error === 'inactive' ? 'Account inactive.' : 'Invalid email or password.'}</p>}
          <SubmitButton pendingText="Signing in…">Sign in</SubmitButton>
        </form>
      </section>
    </main>
  );
}
