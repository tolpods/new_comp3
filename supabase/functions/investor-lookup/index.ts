// Lets the sign-in page know whether a code is a pool code (then it asks for a name and email) or a personal invitation (then it asks for the email).
// It never says whether a personal code exists. Rate limited.
import { handler, json, service, limit, ip } from '../_shared/util.ts';
Deno.serve(handler(async req => {
  const code = String((await req.json().catch(() => ({}))).code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!(await limit('inv_lookup_ip', ip(req), 20, 600))) return json(req, { error: 'rate_limited' }, 429);
  if (code.length !== 7) return json(req, { ok: true, kind: 'invite' });
  const { data } = await service().from('invites').select('status').eq('code', code).maybeSingle();
  return json(req, { ok: true, kind: data?.status === 'pool' ? 'pool' : 'invite' });
}));
