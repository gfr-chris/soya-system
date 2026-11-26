'use server';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

export async function signIn(fd: FormData) {
  const sb = await createClient();
  const { data, error } = await sb.auth.signInWithPassword({ email: String(fd.get('email')), password: String(fd.get('password')) });
  if (error || !data.user) redirect('/login?error=invalid');
  await sb.from('audit_logs').insert({ actor_user_id: data.user.id, action: 'auth.login', entity_type: 'session' });
  redirect('/dashboard');
}
export async function signOut() {
  const sb = await createClient();
  await sb.auth.signOut();
  redirect('/login');
}
