-- Migration 0004: what the live investor portal and admin screens need on top of 0001-0003.
-- Safe to run once, after 0003. Rollback: rollback/0004_down.sql.

-- 1. "Ready-to-use" pool codes: an invite can exist before anyone's name and email are known.
alter table public.invites alter column name drop not null;
alter table public.invites alter column email drop not null;
alter table public.invites drop constraint invites_status_check;
alter table public.invites add constraint invites_status_check check (status in ('pool','invited','used','revoked'));
alter table public.invites add constraint invites_pool_chk check (status = 'pool' or (name is not null and email is not null));

alter table public.invites add column if not exists sent_at timestamptz;
alter table public.invites add column if not exists send_count integer not null default 0;

-- 2. The final-slide selection: four kinds, and a readable label for the admin dashboard.
alter table public.choices drop constraint choices_kind_check;
alter table public.choices add constraint choices_kind_check check (kind in ('opt','other','next','none'));
alter table public.choices add column if not exists label text check (length(label) <= 300);

-- 3. Investors can read their own activity (admins read all). Writes stay limited to the columns granted in 0002.
drop policy if exists events_read on public.events;
create policy events_read on public.events for select to authenticated using (investor_id = public.my_investor_id() or public.is_admin());

-- 4. Support tickets can be raised by people who are not signed in yet ("Trouble with your code?"): the server function inserts them.
--    Reads stay as in 0002 (own tickets, or admin). One more column so the first message is kept with the ticket.
alter table public.tickets add column if not exists message text check (length(message) <= 4000);

-- 5. Default settings the screens read (public so the investor page can show the scheduling links).
insert into public.settings (key, value, is_public) values
  ('calendar', '[{"id":"investment","calendly":"","google":""},{"id":"product","calendly":"","google":""}]'::jsonb, true),
  ('supportEmail', '"investors@tolpods.com"'::jsonb, true)
on conflict (key) do nothing;

-- 6. Let admins log their own actions (invite sent, document downloaded) in the append-only audit log.
create or replace function public.admin_audit(p_action text, p_detail text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.write_audit(left(p_action, 80), left(coalesce(p_detail, ''), 500));
end $$;
revoke all on function public.admin_audit(text, text) from public, anon;
grant execute on function public.admin_audit(text, text) to authenticated;

-- 7. The investor's own invitation code (the code table itself is closed to investors).
create or replace function public.my_invite_code() returns text language sql stable security definer set search_path = public as $$
  select i.code from public.investors v join public.invites i on i.id = v.invite_id where v.user_id = auth.uid() and v.deleted_at is null limit 1
$$;
revoke all on function public.my_invite_code() from public, anon;
grant execute on function public.my_invite_code() to authenticated;

-- 8. Details are locked once the NDA is signed, in the database as well as on screen (the server function that signs for the investor is not affected).
create or replace function public.lock_profile_after_nda() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and (new.profile is distinct from old.profile or new.name is distinct from old.name)
     and exists (select 1 from public.ndas n where n.investor_id = old.id) then
    raise exception 'details_locked' using errcode = 'P0423';
  end if;
  return new;
end $$;
drop trigger if exists investors_lock_profile on public.investors;
create trigger investors_lock_profile before update on public.investors for each row execute function public.lock_profile_after_nda();

-- 9. The SAFE terms the investor agreed to (shown to admins).
alter table public.safes add column if not exists terms jsonb check (pg_column_size(terms) < 4000);
alter table public.safes add column if not exists opt_idx integer;

