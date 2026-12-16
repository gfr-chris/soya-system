import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

const rank = { staff: 1, admin: 2, owner: 3 } as const;
type Role = keyof typeof rank;

/** Server-side role check (RLS enforces the same rules again in Postgres). */
export async function requireUser(min: Role = 'staff') {
  const sb = await createClient();
  const { data } = await sb.auth.getClaims();
  const userId = data?.claims.sub;
  if (typeof userId !== 'string') redirect('/login');
  const { data: profile } = await sb.from('profiles').select('display_name,role,is_active').eq('user_id', userId).single();
  if (!profile?.is_active) redirect('/login?error=inactive');
  if (rank[profile.role as Role] < rank[min]) redirect('/dashboard');
  return { sb, user: { id: userId }, profile: profile as { display_name: string; role: Role } };
}

export async function audit(sb: any, uid: string, action: string, entity: string, id: string | null, before?: unknown, after?: unknown) {
  await sb.from('audit_logs').insert({ actor_user_id: uid, action, entity_type: entity, entity_id: id, before_json: before ?? null, after_json: after ?? null });
}
