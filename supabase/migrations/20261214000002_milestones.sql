-- ---------------------------------------------------------------------------
-- Milestones: the engine that hands out the earned outfits.
--
-- 19 milestones (design/reference/wardrobe-drop2/milestones.json). Fifteen are new
-- and each grants one item from wardrobe drop 2; three were promised at launch and
-- never built (first expense, first trip, five trips: the yellow cap and the party
-- hat have been "earned" items with nothing that granted them); the last, first
-- gift, waits for gifting and is registered switched off.
--
-- How it works
--
--   * Whether a milestone is achieved is decided here and nowhere else. The app
--     reads user_milestones; it cannot write it.
--   * Progress is recomputed from the source rows every time, never incremented, so
--     an edit or a delete cannot inflate a count. Once achieved, a milestone stays
--     achieved whatever happens to the data afterwards.
--   * A grant is one transaction: achieved_at is set and the item lands in
--     user_cosmetics (source 'earned') together, and both writes are idempotent, so
--     a retry or a second trigger firing can never grant twice.
--   * Evaluation hangs off the tables the app's RPCs write (expenses, trip_members,
--     settlements, trips) rather than being pasted into each RPC. save_expense,
--     save_receipt_expense, set_done, force_close_out, mark_settlement,
--     set_settled_up, generate_settlements and accept_invite_token all reach it
--     that way, and so will anything written later.
--   * A milestone must never get in the way of money. Every evaluation runs inside
--     its own exception block: if it fails, the expense still saves, the payment is
--     still marked, and the failure is a warning in the log.
--   * No milestone depends on how much is spent or owed.
--
-- Vocabulary: the pack says "payments", "profiles" and "inventory"; here those are
-- settlements, users and user_cosmetics. paid_at is settlements.marked_at, the
-- moment the payer marked it (a confirmation with no mark sets both), and it is
-- measured from settlements.planned_at, the close-out that payment was part of.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. The facts the milestones need that were not being kept
-- ---------------------------------------------------------------------------

-- Where an expense came from. Derived, not written: a row that points at a receipt
-- came from a scan, and only the receipt flow (save_receipt_expense) can set that
-- pointer. The split type is not evidence: save_expense takes whatever split_type it
-- is sent. Being a generated column means no client and no RPC can claim it.
alter table public.expenses add column if not exists source text
  generated always as (case when receipt_id is not null then 'receipt_scan' else 'manual' end) stored;

-- Saved while there was no connection, and when the phone says it was first tried.
-- Reported by the app and written only by save_expense (there is no update policy on
-- expenses), so the worst a tampered client can do is award itself a lantern.
alter table public.expenses add column if not exists created_offline boolean not null default false;
alter table public.expenses add column if not exists client_created_at timestamptz;

-- When the close-out stage started: the first time the settle-up plan was drawn.
alter table public.trips add column if not exists close_out_at timestamptz;

-- The close-out a payment belongs to. A late expense reopens a trip and the plan is
-- drawn again, but payments already made survive that, so "paid within 24 hours of
-- close-out" has to be measured from the plan the payment was part of, not from
-- whichever plan the trip has now.
alter table public.settlements add column if not exists planned_at timestamptz;

-- The first dazzle a person ever joined, which is how they arrived.
alter table public.users add column if not exists acquisition_trip_id uuid references public.trips (id) on delete set null;
create index if not exists users_acquisition_trip on public.users (acquisition_trip_id) where acquisition_trip_id is not null;

-- Backfill the three that have a history. None of these statements changes a column
-- any existing trigger watches (trip status, names, done_at), so nothing is logged,
-- notified or reopened by them.
update public.trips t
   set close_out_at = x.first_plan
  from (select s.trip_id, min(s.created_at) as first_plan from public.settlements s group by s.trip_id) x
 where x.trip_id = t.id and t.close_out_at is null;
-- a regenerated plan carries a later created_at than the close-out it replaced
update public.trips set close_out_at = settled_at
 where settled_at is not null and (close_out_at is null or close_out_at > settled_at);

update public.settlements s
   set planned_at = least(s.created_at, coalesce(t.close_out_at, s.created_at))
  from public.trips t
 where t.id = s.trip_id and s.planned_at is null;

update public.users u
   set acquisition_trip_id = x.trip_id
  from (select distinct on (m.user_id) m.user_id, m.trip_id
          from public.trip_members m order by m.user_id, m.joined_at, m.trip_id) x
 where x.user_id = u.id and u.acquisition_trip_id is null;

-- ---------------------------------------------------------------------------
-- 2. Milestones, and each person's progress
-- ---------------------------------------------------------------------------
create table if not exists public.milestones (
  id text primary key,
  "group" text not null check ("group" in ('first_trip', 'herd', 'mastery', 'settling', 'loyalty')),
  reward_item_id text references public.cosmetics (id),
  target int not null check (target >= 1),
  active boolean not null default true,
  sort int not null
);

alter table public.milestones enable row level security;
drop policy if exists milestones_read on public.milestones;
create policy milestones_read on public.milestones for select to authenticated using (true);

create table if not exists public.user_milestones (
  user_id uuid not null references public.users (id) on delete cascade,
  milestone_id text not null references public.milestones (id) on delete cascade,
  progress int not null default 0,
  achieved_at timestamptz,
  announced_at timestamptz,
  primary key (user_id, milestone_id),
  constraint user_milestones_announced_after_achieved check (announced_at is null or achieved_at is not null)
);
-- the unlock overlay's queue: achieved, not yet shown
create index if not exists user_milestones_pending on public.user_milestones (user_id, achieved_at)
  where achieved_at is not null and announced_at is null;

alter table public.user_milestones enable row level security;
-- Yours alone to read. No insert, update or delete policy on purpose: the only
-- writers are the security-definer functions below.
drop policy if exists user_milestones_own on public.user_milestones;
create policy user_milestones_own on public.user_milestones for select to authenticated using (user_id = auth.uid());

revoke all on public.milestones, public.user_milestones from anon;
revoke insert, update, delete on public.milestones, public.user_milestones from authenticated;

-- The three launch milestones keep exactly the rewards they were announced with.
-- first_expense never had one. first_gift_sent is switched off, because gifting does
-- not exist yet. Its reward is decided (2026-12-14): the tiara can be had both ways,
-- in the Bachelorette pack as it is today and, once gifting exists, by sending a first
-- gift. Until the milestone is switched on it grants nothing and the tiara is only
-- ever a pack item.
insert into public.milestones (id, "group", reward_item_id, target, active, sort) values
  ('first_expense',          'first_trip', null,               1,  true,  10),
  ('first_dazzle',           'first_trip', 'starter_bandana',  1,  true,  20),
  ('first_receipt_scan',     'first_trip', 'receipt_scarf',    1,  true,  30),
  ('first_done',             'first_trip', 'gold_stripe_trim', 1,  true,  40),
  ('first_gift_sent',        'herd',       'tiara',            1,  false, 50),
  ('friends_joined_3',       'herd',       'bell_collar',      3,  true,  60),
  ('recruiter',              'herd',       'megaphone',        1,  true,  70),
  ('herd_paid_48h',          'herd',       'medal',            1,  true,  80),
  ('itemized_splits_10',     'mastery',    'monocle',          10, true,  90),
  ('first_nights_split',     'mastery',    'sleep_mask',       1,  true,  100),
  ('first_foreign_currency', 'mastery',    'passport_pouch',   1,  true,  110),
  ('first_offline_expense',  'mastery',    'lantern',          1,  true,  120),
  ('first_in',               'settling',   'stopwatch',        1,  true,  130),
  ('first_quick_pay',        'settling',   'lightning_pin',    1,  true,  140),
  ('quick_pay_streak_3',     'settling',   'halo',             3,  true,  150),
  ('first_trip_settled',     'loyalty',    'cap',              1,  true,  160),
  ('trips_settled_5',        'loyalty',    'party',            5,  true,  170),
  ('trips_settled_10',       'loyalty',    'propeller_cap',    10, true,  180),
  ('trips_settled_25',       'loyalty',    'cape',             25, true,  190)
on conflict (id) do update set
  "group" = excluded."group", reward_item_id = excluded.reward_item_id,
  target = excluded.target, active = excluded.active, sort = excluded.sort;

-- every earned item has exactly one active milestone behind it, and the two agree
-- (the tiara is the one reward that is also sold, and its milestone is not active yet)
do $$
declare bad text;
begin
  select string_agg(c.id, ', ') into bad from public.cosmetics c
   where c.status = 'earned'
     and not exists (select 1 from public.milestones m where m.id = c.earn_rule and m.reward_item_id = c.id and m.active);
  if bad is not null then raise exception 'earned items with no active milestone: %', bad; end if;
  select string_agg(m.id, ', ') into bad from public.milestones m join public.cosmetics c on c.id = m.reward_item_id
   where m.active and (c.status <> 'earned' or c.earn_rule is distinct from m.id);
  if bad is not null then raise exception 'milestones that reward something not earned by them: %', bad; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Thresholds, as settings rather than code
-- ---------------------------------------------------------------------------
insert into private.config (key, value) values
  ('milestone_min_members', '2'),             -- a qualifying trip has at least this many members with accounts
  ('milestone_min_trip_age_minutes', '60'),   -- and closed out at least this long after it was created
  ('milestone_quick_pay_hours', '24'),
  ('milestone_herd_paid_hours', '48'),
  ('milestone_offline_min_seconds', '60')
on conflict (key) do nothing;

create or replace function private.ms_int(p_key text, p_default int)
returns int language plpgsql stable security definer set search_path = private as $$
declare v text;
begin
  select value into v from private.config where key = p_key;
  -- a setting somebody mistyped must not take the engine down with it
  if v is null or v !~ '^[0-9]{1,9}$' then return p_default; end if;
  return v::int;
end $$;

-- ---------------------------------------------------------------------------
-- 4. The shared definitions
-- ---------------------------------------------------------------------------

/**
 * A qualifying settled trip (milestones.json, definitions): at least two members with
 * accounts; at least one expense over zero; everyone's stripe in; close-out happened;
 * every payment paid; and the close-out came at least an hour after the trip was made.
 * The amount test is only a guard against empty trips: nothing here looks at how much.
 */
create or replace function private.trip_qualifies(p_trip uuid)
returns boolean language sql stable security definer set search_path = public, private as $$
  select coalesce((
    select t.close_out_at is not null
       and t.close_out_at >= t.created_at + make_interval(mins => private.ms_int('milestone_min_trip_age_minutes', 60))
       and (select count(*) from public.trip_members m join public.users u on u.id = m.user_id
             where m.trip_id = t.id and m.removed_at is null and u.deleted_at is null) >= private.ms_int('milestone_min_members', 2)
       and exists (select 1 from public.expenses e where e.trip_id = t.id and e.deleted_at is null and e.base_amount_cents > 0)
       and not exists (select 1 from public.trip_members m where m.trip_id = t.id and m.removed_at is null and m.done_at is null)
       and exists (select 1 from public.settlements s where s.trip_id = t.id)
       and not exists (select 1 from public.settlements s where s.trip_id = t.id and s.status = 'pending')
      from public.trips t where t.id = p_trip), false);
$$;

/**
 * Whether this person has ever tapped Done on this trip themselves. Read from the
 * history the members_guard trigger has kept since launch, where the actor is whoever
 * made the change: an owner's force close-out is the owner's action, not the member's,
 * so it does not count as a tap. `p_current` narrows it to the Done that stands now.
 */
create or replace function private.tapped_done(p_trip uuid, p_user uuid, p_current boolean default false)
returns boolean language sql stable security definer set search_path = public, private as $$
  select case when p_current then
    coalesce((
      select h.actor_id = p_user
        from public.expense_history h
       where h.trip_id = p_trip and h.action = 'done.set' and h.after_json->>'user_id' = p_user::text
       order by h.at desc, h.id desc limit 1), false)
    and exists (select 1 from public.trip_members m where m.trip_id = p_trip and m.user_id = p_user and m.done_at is not null)
  else
    exists (select 1 from public.expense_history h
             where h.trip_id = p_trip and h.action = 'done.set' and h.actor_id = p_user and h.after_json->>'user_id' = p_user::text)
  end;
$$;

/**
 * When this person's current Done was set, by the server's clock. done_at itself can be
 * written by a trip's owner, their own included; the history row's timestamp cannot.
 */
create or replace function private.done_set_at(p_trip uuid, p_user uuid)
returns timestamptz language sql stable security definer set search_path = public, private as $$
  select coalesce(
    (select h.at from public.expense_history h
      where h.trip_id = p_trip and h.action = 'done.set' and h.after_json->>'user_id' = p_user::text
      order by h.at desc, h.id desc limit 1),
    (select m.done_at from public.trip_members m where m.trip_id = p_trip and m.user_id = p_user));
$$;

-- ---------------------------------------------------------------------------
-- 5. Progress: one number per milestone, recomputed from the rows
--
-- A pure read. `p_only` limits the work to the milestones an event can move.
-- ---------------------------------------------------------------------------
create or replace function private.milestone_progress(p_user uuid, p_only text[] default null)
returns table (ms_id text, ms_progress int)
language plpgsql stable security definer set search_path = public, private as $$
declare
  v_quick interval := make_interval(hours => private.ms_int('milestone_quick_pay_hours', 24));
  v_herd interval := make_interval(hours => private.ms_int('milestone_herd_paid_hours', 48));
  v_offline interval := make_interval(secs => private.ms_int('milestone_offline_min_seconds', 60));
  v_n int;
begin
  -- ── first trip ──
  if p_only is null or 'first_expense' = any(p_only) then
    return query select 'first_expense'::text, count(*)::int
      from public.expenses e where e.created_by = p_user and e.deleted_at is null;
  end if;

  if p_only is null or 'first_dazzle' = any(p_only) then
    -- started or joined: an invitee gets the early win too
    return query select 'first_dazzle'::text, count(*)::int
      from public.trip_members m where m.user_id = p_user;
  end if;

  if p_only is null or 'first_receipt_scan' = any(p_only) then
    -- saved, not just scanned: an abandoned scan never becomes an expense row
    return query select 'first_receipt_scan'::text, count(*)::int
      from public.expenses e where e.created_by = p_user and e.deleted_at is null and e.source = 'receipt_scan';
  end if;

  if p_only is null or 'first_done' = any(p_only) then
    return query select 'first_done'::text, count(distinct m.trip_id)::int
      from public.trip_members m where m.user_id = p_user and private.tapped_done(m.trip_id, p_user);
  end if;

  -- ── the herd ──
  if p_only is null or 'friends_joined_3' = any(p_only) then
    -- different people who joined a dazzle this person started AND took part: logged an
    -- expense there or tapped Done there. An invite that was only sent never counts.
    return query select 'friends_joined_3'::text, count(distinct m.user_id)::int
      from public.trips t
      join public.trip_members m on m.trip_id = t.id and m.user_id <> p_user
      join public.users u on u.id = m.user_id and u.deleted_at is null
     where t.created_by = p_user
       and (exists (select 1 from public.expenses e where e.trip_id = t.id and e.created_by = m.user_id and e.deleted_at is null)
            or private.tapped_done(t.id, m.user_id));
  end if;

  if p_only is null or 'recruiter' = any(p_only) then
    -- someone whose first dazzle was one of this person's went on to start their own,
    -- and somebody joined it
    return query select 'recruiter'::text, count(*)::int
      from public.users f
      join public.trips t0 on t0.id = f.acquisition_trip_id
     where t0.created_by = p_user and f.id <> p_user and f.deleted_at is null
       and exists (
         select 1 from public.trips t2
          where t2.created_by = f.id and t2.id <> t0.id
            and (select count(*) from public.trip_members m where m.trip_id = t2.id and m.removed_at is null) >= 2);
  end if;

  if p_only is null or 'herd_paid_48h' = any(p_only) then
    -- everyone on the trip, payers and payees alike
    return query select 'herd_paid_48h'::text, count(*)::int
      from public.trip_members me
      join public.trips t on t.id = me.trip_id
     where me.user_id = p_user and me.removed_at is null and private.trip_qualifies(t.id)
       and (select count(*) from public.trip_members m join public.users u on u.id = m.user_id
             where m.trip_id = t.id and m.removed_at is null and u.deleted_at is null) >= 3
       -- each payment against the plan it was part of
       and not exists (select 1 from public.settlements s
                        where s.trip_id = t.id
                          and coalesce(s.marked_at, s.confirmed_at) > coalesce(s.planned_at, t.close_out_at) + v_herd);
  end if;

  -- ── mastery ──
  if p_only is null or 'itemized_splits_10' = any(p_only) then
    -- a receipt, split by item: the receipt is what makes it one
    return query select 'itemized_splits_10'::text, count(*)::int
      from public.expenses e
     where e.created_by = p_user and e.deleted_at is null and e.split_type = 'itemized' and e.source = 'receipt_scan';
  end if;

  if p_only is null or 'first_nights_split' = any(p_only) then
    return query select 'first_nights_split'::text, count(*)::int
      from public.expenses e where e.created_by = p_user and e.deleted_at is null and e.split_type = 'nights';
  end if;

  if p_only is null or 'first_foreign_currency' = any(p_only) then
    return query select 'first_foreign_currency'::text, count(*)::int
      from public.expenses e join public.trips t on t.id = e.trip_id
     where e.created_by = p_user and e.deleted_at is null and e.currency <> t.base_currency;
  end if;

  if p_only is null or 'first_offline_expense' = any(p_only) then
    -- the phone says it was offline, and the server saw it arrive at least a minute later
    return query select 'first_offline_expense'::text, count(*)::int
      from public.expenses e
     where e.created_by = p_user and e.deleted_at is null and e.created_offline
       and e.client_created_at is not null and e.created_at - e.client_created_at >= v_offline;
  end if;

  -- ── settling ──
  if p_only is null or 'first_in' = any(p_only) then
    -- on a trip of three or more where every stripe is now in, this person's own tap is
    -- strictly the earliest, by the server's record of when each Done was set. A tie is
    -- nobody's: a forced close-out stamps everyone at once.
    return query select 'first_in'::text, count(*)::int
      from public.trip_members me
     where me.user_id = p_user and me.removed_at is null and me.done_at is not null
       and (select count(*) from public.trip_members m where m.trip_id = me.trip_id and m.removed_at is null) >= 3
       and not exists (select 1 from public.trip_members m where m.trip_id = me.trip_id and m.removed_at is null and m.done_at is null)
       and private.tapped_done(me.trip_id, p_user, true)
       and not exists (select 1 from public.trip_members m
                        where m.trip_id = me.trip_id and m.removed_at is null and m.user_id <> p_user
                          and private.done_set_at(m.trip_id, m.user_id) <= private.done_set_at(me.trip_id, p_user));
  end if;

  if p_only is null or 'first_quick_pay' = any(p_only) then
    -- Venmo, Cash App, PayPal or "Paid another way": whatever was recorded as paid
    return query select 'first_quick_pay'::text, count(*)::int
      from public.settlements s join public.trips t on t.id = s.trip_id
     where s.from_user = p_user and s.status <> 'pending'
       -- measured from the plan this payment was part of, not the trip's latest one
       and coalesce(s.marked_at, s.confirmed_at) <= coalesce(s.planned_at, t.close_out_at) + v_quick;
  end if;

  if p_only is null or 'quick_pay_streak_3' = any(p_only) then
    -- The run of fast payments at the end of this person's qualifying trips, newest
    -- first. A trip where they owed nothing is not in the list at all, so it neither
    -- counts nor breaks the run; a late payment ends it.
    return query
      with owed as (
        select t.id, t.close_out_at,
               not exists (select 1 from public.settlements s
                            where s.trip_id = t.id and s.from_user = p_user
                              and coalesce(s.marked_at, s.confirmed_at) > coalesce(s.planned_at, t.close_out_at) + v_quick) as fast
          from public.trip_members me
          join public.trips t on t.id = me.trip_id
         where me.user_id = p_user and me.removed_at is null and private.trip_qualifies(t.id)
           and exists (select 1 from public.settlements s where s.trip_id = t.id and s.from_user = p_user)
      ), ranked as (
        select o.fast,
               row_number() over (order by o.close_out_at desc, o.id) as rn
          from owed o
      )
      select 'quick_pay_streak_3'::text,
             (select count(*) from ranked r
               where r.rn < coalesce((select min(x.rn) from ranked x where not x.fast), 2147483647))::int;
  end if;

  -- ── loyalty: one count, four rungs ──
  if p_only is null or p_only && array['first_trip_settled', 'trips_settled_5', 'trips_settled_10', 'trips_settled_25'] then
    select count(*)::int into v_n
      from public.trip_members me
     where me.user_id = p_user and me.removed_at is null and private.trip_qualifies(me.trip_id);
    return query select x.id, v_n
      from unnest(array['first_trip_settled', 'trips_settled_5', 'trips_settled_10', 'trips_settled_25']) as x (id)
     where p_only is null or x.id = any(p_only);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Evaluate, and grant
-- ---------------------------------------------------------------------------

/**
 * Bring one person's milestones up to date. Returns how many were newly achieved.
 *
 * The grant: achieved_at is written by an upsert that only ever fills an empty
 * achieved_at, and the item goes into user_cosmetics with `on conflict do nothing`.
 * Both sit in the caller's transaction, so they land together or not at all, and
 * running this twice grants once.
 *
 * A milestone with no reward (first expense) is marked announced as it is achieved:
 * there is no item to unlock, so there is nothing for the overlay to say.
 */
create or replace function private.evaluate_milestones(p_user uuid, p_only text[] default null, p_backfill boolean default false)
returns int language plpgsql security definer set search_path = public, private as $$
declare r record; v_new int := 0;
begin
  if p_user is null then return 0; end if;
  if not exists (select 1 from public.users u where u.id = p_user and u.deleted_at is null) then return 0; end if;

  for r in
    select m.id, m.target, m.reward_item_id,
           least(p.ms_progress, m.target) as progress,
           um.progress as was, um.achieved_at, (um.user_id is not null) as has_row
      from private.milestone_progress(p_user, p_only) p
      join public.milestones m on m.id = p.ms_id and m.active
      left join public.user_milestones um on um.user_id = p_user and um.milestone_id = m.id
  loop
    if r.achieved_at is not null then continue; end if;   -- achieved stays achieved

    if r.progress >= r.target then
      insert into public.user_milestones as um (user_id, milestone_id, progress, achieved_at, announced_at)
      values (p_user, r.id, r.target, now(), case when r.reward_item_id is null then now() end)
      on conflict (user_id, milestone_id) do update
        set progress = excluded.progress, achieved_at = excluded.achieved_at, announced_at = excluded.announced_at
      where um.achieved_at is null;
      if found then
        if r.reward_item_id is not null then
          insert into public.user_cosmetics (user_id, cosmetic_id, source)
          values (p_user, r.reward_item_id, 'earned')
          on conflict (user_id, cosmetic_id) do nothing;
        end if;
        -- first-party analytics, like every other event: no user id on the row
        insert into public.client_events (name, props)
        values ('milestone_achieved', jsonb_build_object('milestone_id', r.id, 'item_id', r.reward_item_id, 'backfill', p_backfill));
        v_new := v_new + 1;
      end if;
    elsif r.has_row and r.progress is distinct from r.was then
      update public.user_milestones set progress = r.progress
       where user_id = p_user and milestone_id = r.id and achieved_at is null;
    elsif not r.has_row and r.progress > 0 then
      insert into public.user_milestones as um (user_id, milestone_id, progress)
      values (p_user, r.id, r.progress)
      on conflict (user_id, milestone_id) do update set progress = excluded.progress
      where um.achieved_at is null;
    end if;
  end loop;
  return v_new;
end $$;

/** Everyone on a trip. The medal goes to every member, so the trip is the unit. */
create or replace function private.evaluate_trip_milestones(p_trip uuid, p_only text[])
returns void language plpgsql security definer set search_path = public, private as $$
declare m record;
begin
  for m in select user_id from public.trip_members where trip_id = p_trip and removed_at is null loop
    perform private.evaluate_milestones(m.user_id, p_only);
  end loop;
end $$;

revoke all on function private.ms_int(text, int), private.trip_qualifies(uuid), private.tapped_done(uuid, uuid, boolean),
  private.done_set_at(uuid, uuid),
  private.milestone_progress(uuid, text[]), private.evaluate_milestones(uuid, text[], boolean),
  private.evaluate_trip_milestones(uuid, text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Where it is called from
--
-- Each trigger function does its work inside `begin ... exception when others`,
-- which is a savepoint: a failure in here is rolled back on its own and reported
-- as a warning, and the statement that fired the trigger carries on untouched.
-- ---------------------------------------------------------------------------

-- An expense saved, edited or deleted.
create or replace function private.ms_on_expense()
returns trigger language plpgsql security definer set search_path = public, private as $$
declare v_owner uuid;
begin
  begin
    if tg_op = 'INSERT' then
      -- A new expense withdraws every stripe (expenses_reset_done), so the plan has to be
      -- drawn again: the close-out that was is no longer the one people pay against.
      perform set_config('checkm8.milestones', '1', true);
      update public.trips set close_out_at = null where id = new.trip_id and close_out_at is not null;
    end if;
    perform private.evaluate_milestones(new.created_by, array[
      'first_expense', 'first_receipt_scan', 'itemized_splits_10', 'first_nights_split',
      'first_foreign_currency', 'first_offline_expense']);
    select t.created_by into v_owner from public.trips t where t.id = new.trip_id;
    if v_owner is distinct from new.created_by then
      perform private.evaluate_milestones(v_owner, array['friends_joined_3']);
    end if;
  exception when others then
    raise warning 'milestones (expense %): % [%]', new.id, sqlerrm, sqlstate;
  end;
  return null;
end $$;

drop trigger if exists expenses_milestones on public.expenses;
create trigger expenses_milestones
  after insert or update of deleted_at, split_type, currency, receipt_id, created_offline, client_created_at on public.expenses
  for each row execute function private.ms_on_expense();

-- Someone started or joined a dazzle.
create or replace function private.ms_on_member_joined()
returns trigger language plpgsql security definer set search_path = public, private as $$
declare v_creator uuid; v_recruiter uuid;
begin
  begin
    -- the first dazzle a person is ever on is how they arrived
    update public.users u set acquisition_trip_id = new.trip_id
     where u.id = new.user_id and u.acquisition_trip_id is null
       and not exists (select 1 from public.trip_members m where m.user_id = new.user_id and m.trip_id <> new.trip_id);

    perform private.evaluate_milestones(new.user_id, array['first_dazzle']);

    -- this dazzle may just have got its second member: whoever brought its creator in
    -- has recruited someone who now runs their own
    select t.created_by into v_creator from public.trips t where t.id = new.trip_id;
    select t0.created_by into v_recruiter
      from public.users f join public.trips t0 on t0.id = f.acquisition_trip_id
     where f.id = v_creator;
    if v_recruiter is not null and v_recruiter <> v_creator then
      perform private.evaluate_milestones(v_recruiter, array['recruiter']);
    end if;
  exception when others then
    raise warning 'milestones (member % on %): % [%]', new.user_id, new.trip_id, sqlerrm, sqlstate;
  end;
  return null;
end $$;

drop trigger if exists members_milestones_joined on public.trip_members;
create trigger members_milestones_joined
  after insert on public.trip_members
  for each row execute function private.ms_on_member_joined();

-- A stripe went in, or was taken back.
create or replace function private.ms_on_member_done()
returns trigger language plpgsql security definer set search_path = public, private as $$
declare v_owner uuid;
begin
  if new.done_at is not distinct from old.done_at or new.done_at is null then return null; end if;
  begin
    perform private.evaluate_milestones(new.user_id, array['first_done']);
    select t.created_by into v_owner from public.trips t where t.id = new.trip_id;
    if v_owner is distinct from new.user_id then
      perform private.evaluate_milestones(v_owner, array['friends_joined_3']);
    end if;
    -- "first in" is decided when the trip reaches all-done, not at the tap
    if not exists (select 1 from public.trip_members m where m.trip_id = new.trip_id and m.removed_at is null and m.done_at is null) then
      perform private.evaluate_trip_milestones(new.trip_id, array[
        'first_in', 'first_trip_settled', 'trips_settled_5', 'trips_settled_10', 'trips_settled_25',
        'herd_paid_48h', 'quick_pay_streak_3']);
    end if;
  exception when others then
    raise warning 'milestones (done % on %): % [%]', new.user_id, new.trip_id, sqlerrm, sqlstate;
  end;
  return null;
end $$;

drop trigger if exists members_milestones_done on public.trip_members;
create trigger members_milestones_done
  after update of done_at on public.trip_members
  for each row execute function private.ms_on_member_done();

-- The settle-up plan was drawn: that is the close-out.
create or replace function private.ms_on_settlement_created()
returns trigger language plpgsql security definer set search_path = public, private as $$
begin
  begin
    perform set_config('checkm8.milestones', '1', true);
    update public.trips set close_out_at = now() where id = new.trip_id and close_out_at is null;
  exception when others then
    raise warning 'milestones (close-out %): % [%]', new.trip_id, sqlerrm, sqlstate;
  end;
  return null;
end $$;

-- ...and each payment remembers which close-out it belongs to. This one runs before the
-- insert and so cannot hide behind a savepoint; it is two assignments, and if reading
-- the trip fails it falls back to the clock rather than refusing the payment.
create or replace function private.ms_settlement_before_insert()
returns trigger language plpgsql security definer set search_path = public, private as $$
begin
  begin
    new.planned_at := coalesce((select t.close_out_at from public.trips t where t.id = new.trip_id), now());
  exception when others then
    new.planned_at := now();
  end;
  return new;
end $$;

drop trigger if exists settlements_milestones_planned on public.settlements;
create trigger settlements_milestones_planned
  before insert on public.settlements
  for each row execute function private.ms_settlement_before_insert();

drop trigger if exists settlements_milestones_created on public.settlements;
create trigger settlements_milestones_created
  after insert on public.settlements
  for each row execute function private.ms_on_settlement_created();

-- A payment was marked paid, confirmed, or unmarked.
create or replace function private.ms_on_settlement_status()
returns trigger language plpgsql security definer set search_path = public, private as $$
begin
  if (new.status = 'pending') = (old.status = 'pending') then return null; end if;   -- marked → confirmed changes nothing here
  begin
    perform private.evaluate_milestones(new.from_user, array['first_quick_pay']);
    -- the last payment in is what settles a trip, so only then is the herd worth a look
    if not exists (select 1 from public.settlements s where s.trip_id = new.trip_id and s.status = 'pending') then
      perform private.evaluate_trip_milestones(new.trip_id, array[
        'first_trip_settled', 'trips_settled_5', 'trips_settled_10', 'trips_settled_25',
        'herd_paid_48h', 'quick_pay_streak_3']);
    end if;
  exception when others then
    raise warning 'milestones (payment %): % [%]', new.id, sqlerrm, sqlstate;
  end;
  return null;
end $$;

drop trigger if exists settlements_milestones_status on public.settlements;
create trigger settlements_milestones_status
  after update of status on public.settlements
  for each row execute function private.ms_on_settlement_status();

-- The trip itself. close_out_at is the server's to set: an owner may edit their
-- trip's title and dates directly, and must not be able to backdate a close-out
-- into a fast payment. A trip that becomes settled without a new plan being drawn
-- (a late expense that left nothing more to pay) still gets its close-out stamped.
create or replace function private.ms_trip_before_update()
returns trigger language plpgsql security definer set search_path = public, private as $$
begin
  -- the one-hour rule is measured from created_at, so a signed-in client may not move it
  if auth.uid() is not null and new.created_at is distinct from old.created_at then
    new.created_at := old.created_at;
  end if;
  if new.close_out_at is distinct from old.close_out_at
     and current_setting('checkm8.milestones', true) is distinct from '1' then
    raise exception 'close_out_at is set by the server' using errcode = '42501';
  end if;
  if new.status = 'settled' and old.status is distinct from 'settled' and new.close_out_at is null then
    new.close_out_at := now();
  end if;
  return new;
end $$;

drop trigger if exists trips_milestones_before on public.trips;
create trigger trips_milestones_before
  before update on public.trips
  for each row execute function private.ms_trip_before_update();

-- A trip is inserted directly by the app, under a policy that checks only who created
-- it. The app sends neither of these columns; a client that does is not believed.
create or replace function private.ms_trip_before_insert()
returns trigger language plpgsql security definer set search_path = public, private as $$
begin
  if auth.uid() is not null then
    new.created_at := now();
    new.close_out_at := null;
  end if;
  return new;
end $$;

drop trigger if exists trips_milestones_before_insert on public.trips;
create trigger trips_milestones_before_insert
  before insert on public.trips
  for each row execute function private.ms_trip_before_insert();

create or replace function private.ms_on_trip_settled()
returns trigger language plpgsql security definer set search_path = public, private as $$
begin
  if not (new.status = 'settled' and old.status is distinct from 'settled') then return null; end if;
  begin
    perform private.evaluate_trip_milestones(new.id, array[
      'first_trip_settled', 'trips_settled_5', 'trips_settled_10', 'trips_settled_25',
      'herd_paid_48h', 'first_quick_pay', 'quick_pay_streak_3']);
  exception when others then
    raise warning 'milestones (trip %): % [%]', new.id, sqlerrm, sqlstate;
  end;
  return null;
end $$;

drop trigger if exists trips_milestones_settled on public.trips;
create trigger trips_milestones_settled
  after update of status on public.trips
  for each row execute function private.ms_on_trip_settled();

revoke all on function private.ms_on_expense(), private.ms_on_member_joined(), private.ms_on_member_done(),
  private.ms_on_settlement_created(), private.ms_on_settlement_status(), private.ms_trip_before_update(),
  private.ms_on_trip_settled(), private.ms_settlement_before_insert(), private.ms_trip_before_insert()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. What the app may do
-- ---------------------------------------------------------------------------

/**
 * The unlock overlay was shown and answered, with "Wear it now" or "Not now". Either
 * way it must never show again. Only your own, only ones that are achieved, and only
 * once: a second call changes nothing. Equipping is set_outfit's job, not this one's.
 */
create or replace function public.announce_milestones(p_ids text[])
returns int language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); n int;
begin
  if v_uid is null then raise exception 'sign in first' using errcode = '42501'; end if;
  update public.user_milestones
     set announced_at = now()
   where user_id = v_uid and milestone_id = any(coalesce(p_ids, '{}'))
     and achieved_at is not null and announced_at is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.announce_milestones(text[]) from public, anon;
grant execute on function public.announce_milestones(text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. save_expense carries the offline flag
--
-- The function is the one from 20261001000002 with two columns added to the insert
-- of a NEW expense, and nothing else changed (packages/core/test/milestones.test.ts
-- diffs the two). An edit never sets them: what matters is how the expense arrived.
-- The timestamp is parsed defensively, because a phone with a strange clock must
-- still be able to save an expense.
-- ---------------------------------------------------------------------------
create or replace function private.client_time(p_text text)
returns timestamptz language plpgsql stable set search_path = public as $$
declare v timestamptz;
begin
  if p_text is null or btrim(p_text) = '' then return null; end if;
  begin
    v := p_text::timestamptz;
  exception when others then
    return null;
  end;
  -- not in the future, and not older than the app has existed
  if v > now() or v < now() - interval '90 days' then return null; end if;
  return v;
end $$;
revoke all on function private.client_time(text) from public, anon, authenticated;

create or replace function public.save_expense(p jsonb)
returns uuid language plpgsql security definer set search_path = public, private as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_new boolean := (nullif(p->>'id', '') is null);
  v_trip uuid := (p->>'trip_id')::uuid;
  v_amount integer := (p->>'amount_cents')::integer;
  v_tip integer := coalesce((p->>'tip_cents')::integer, 0);
  v_currency text := upper(coalesce(p->>'currency', 'USD'));
  v_base_currency text;
  v_status public.trip_status;
  v_fx numeric := coalesce((p->>'fx_rate')::numeric, 1);
  v_base integer;
  v_nights integer := (p->>'nights')::integer;
  v_owner boolean;
  v_creator uuid;
  v_payers uuid[];
  v_existing_payers uuid[];
  r jsonb;
  rem integer;
begin
  if not public.is_trip_member(v_trip) then raise exception 'not a member of this trip' using errcode = '42501'; end if;
  select base_currency, status into v_base_currency, v_status from public.trips where id = v_trip;
  if jsonb_typeof(p->'payers') <> 'array' or jsonb_array_length(p->'payers') = 0 then raise exception 'someone has to have paid' using errcode = '23514'; end if;
  if jsonb_typeof(p->'shares') <> 'array' or jsonb_array_length(p->'shares') = 0 then raise exception 'pick at least one person' using errcode = '23514'; end if;
  if v_amount + v_tip <= 0 then raise exception 'enter an amount' using errcode = '23514'; end if;

  -- the rate is locked server-side: base currency means 1, anything else must be positive
  if v_currency = v_base_currency then v_fx := 1; end if;
  if v_fx is null or v_fx <= 0 then raise exception 'the exchange rate has to be above zero' using errcode = '23514'; end if;
  v_base := round((v_amount + v_tip) * v_fx)::integer;

  v_owner := public.is_trip_owner(v_trip);
  select array_agg((x->>'user_id')::uuid order by (x->>'user_id')) into v_payers from jsonb_array_elements(p->'payers') x;

  if v_new then
    v_creator := auth.uid();
    if not v_owner and v_payers <> array[auth.uid()] then
      raise exception 'you can only log expenses you paid for' using errcode = '42501';
    end if;
    perform private.mark_internal();
    if v_status = 'settled' then
      update public.trips set status = 'open', settled_at = null where id = v_trip;  -- a late expense reopens the trip
    end if;
    insert into public.expenses (trip_id, description, category, subcategory, amount_cents, tip_cents, currency, fx_rate, base_amount_cents, split_type, nights, receipt_url, created_by, created_offline, client_created_at)
    values (v_trip, p->>'description', p->>'category', nullif(p->>'subcategory', ''), v_amount, v_tip, v_currency, v_fx, v_base,
            coalesce((p->>'split_type')::public.split_type, 'equal'), v_nights, nullif(p->>'receipt_url', ''), auth.uid(),
            coalesce(p->>'created_offline', '') = 'true' and private.client_time(p->>'client_created_at') is not null,
            case when coalesce(p->>'created_offline', '') = 'true' then private.client_time(p->>'client_created_at') end)
    returning id into v_id;
  else
    select created_by into v_creator from public.expenses where id = v_id and trip_id = v_trip and deleted_at is null;
    if v_creator is null then raise exception 'expense not found' using errcode = 'P0002'; end if;
    select array_agg(user_id order by user_id::text) into v_existing_payers from public.expense_payers where expense_id = v_id;
    if not v_owner then
      if auth.uid() = v_creator then
        if v_payers <> array[auth.uid()] then raise exception 'you can only log expenses you paid for' using errcode = '42501'; end if;
      elsif v_payers <> v_existing_payers then
        raise exception 'only the trip owner can change who paid' using errcode = '42501';
      end if;
    end if;
    update public.expenses set
      description = p->>'description', category = p->>'category', subcategory = nullif(p->>'subcategory', ''),
      amount_cents = v_amount, tip_cents = v_tip, currency = v_currency, fx_rate = v_fx, base_amount_cents = v_base,
      split_type = coalesce((p->>'split_type')::public.split_type, split_type), nights = v_nights,
      receipt_url = coalesce(nullif(p->>'receipt_url', ''), receipt_url)
    where id = v_id;
    delete from public.expense_payers where expense_id = v_id;
    delete from public.expense_shares where expense_id = v_id;
  end if;

  -- payers: client cents, base recomputed (floor, then largest remainder)
  for r in select * from jsonb_array_elements(p->'payers') loop
    insert into public.expense_payers (expense_id, user_id, amount_cents, base_amount_cents)
    values (v_id, (r->>'user_id')::uuid, (r->>'amount_cents')::integer, floor((r->>'amount_cents')::integer * v_fx)::integer);
  end loop;
  select v_base - coalesce(sum(base_amount_cents), 0) into rem from public.expense_payers where expense_id = v_id;
  if rem < 0 then raise exception 'payers add up to more than the total' using errcode = '23514'; end if;
  update public.expense_payers q set base_amount_cents = base_amount_cents + 1
   where (q.expense_id, q.user_id) in (
     select expense_id, user_id from public.expense_payers where expense_id = v_id
      order by (amount_cents * v_fx - floor(amount_cents * v_fx)) desc, user_id limit rem);

  -- shares: same treatment; night data must be consistent when present
  for r in select * from jsonb_array_elements(p->'shares') loop
    if v_nights is not null and jsonb_typeof(r->'night_presence') = 'array' and jsonb_array_length(r->'night_presence') <> v_nights then
      raise exception 'night ticks do not match the number of nights' using errcode = '23514';
    end if;
    insert into public.expense_shares (expense_id, user_id, share_cents, base_share_cents, nights, night_presence)
    values (v_id, (r->>'user_id')::uuid, (r->>'share_cents')::integer, floor((r->>'share_cents')::integer * v_fx)::integer,
            (r->>'nights')::integer,
            case when jsonb_typeof(r->'night_presence') = 'array' then array(select (x)::boolean from jsonb_array_elements_text(r->'night_presence') x) else null end);
  end loop;
  select v_base - coalesce(sum(base_share_cents), 0) into rem from public.expense_shares where expense_id = v_id;
  if rem < 0 then raise exception 'shares add up to more than the total' using errcode = '23514'; end if;
  update public.expense_shares q set base_share_cents = base_share_cents + 1
   where (q.expense_id, q.user_id) in (
     select expense_id, user_id from public.expense_shares where expense_id = v_id
      order by (share_cents * v_fx - floor(share_cents * v_fx)) desc, user_id limit rem);

  if v_new then perform public.notify_expense(v_id, 'create'); end if;  -- edits are history only (spec: Done gate)
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- 10. The overlay's three events join the analytics allow-list
--
-- log_event from 20261019000001 with three names added. milestone_achieved is
-- written by the engine itself, above, so it is not a name a client may send.
-- ---------------------------------------------------------------------------
create or replace function public.log_event(
  p_name text,
  p_props jsonb default '{}'::jsonb,
  p_platform text default null,
  p_app_version text default null,
  p_anon_id text default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_onboarding boolean;
begin
  v_onboarding := p_name in (
    'onboarding_landing_seen', 'onboarding_signup_started', 'onboarding_phone_entered',
    'onboarding_code_sent', 'onboarding_code_verified', 'onboarding_profile_saved',
    'onboarding_payment_added', 'onboarding_finished',
    'login_started', 'login_succeeded'
  );

  if not v_onboarding and p_name not in (
    'receipt_scan_started', 'receipt_read_ready', 'receipt_read_failed', 'receipt_line_edited',
    'tip_selected', 'split_method_chosen', 'split_rest_used', 'receipt_expense_saved',
    'trip_created', 'invite_sent', 'expense_added', 'done_tapped', 'closeout_opened', 'payment_opened',
    'unlock_overlay_shown', 'unlock_overlay_wear', 'unlock_overlay_dismiss'
  ) then
    return;
  end if;

  -- receipt and activity events still need a session; onboarding does not,
  -- because most of it happens before there is one
  if auth.uid() is null and not v_onboarding then return; end if;

  if pg_column_size(p_props) > 2048 then p_props := '{}'::jsonb; end if;
  insert into public.client_events (name, props, platform, app_version, anon_id)
  values (p_name, coalesce(p_props, '{}'::jsonb), left(p_platform, 20), left(p_app_version, 40), left(p_anon_id, 64));
end $$;

-- ---------------------------------------------------------------------------
-- 11. Backfill
--
-- Everyone gets what they have already earned. It runs as this migration applies
-- (the last statement below), so once this is merged the work is live for people
-- who joined before it as much as for people who join after.
--
-- It is also a function, because it is worth being able to ask first and to run
-- again:
--
--   select * from private.milestone_backfill();        -- dry run: what would be granted
--   select * from private.milestone_backfill(false);   -- grant
--
-- The dry run is a pure read. The real run is the same evaluation the triggers
-- use, so running it again grants nothing twice; each person is evaluated in
-- their own exception block, so one odd account cannot stop the rest. The app
-- shows at most three unlock overlays in a session and folds the others into
-- "+N more in your closet", so a long-standing account is not buried.
-- ---------------------------------------------------------------------------
create or replace function private.milestone_backfill(p_dry_run boolean default true)
returns table (milestone text, to_grant int, already_achieved int)
language plpgsql security definer set search_path = public, private as $$
declare u record; v_failed int := 0;
begin
  if p_dry_run then
    return query
      select m.id,
             (count(*) filter (where p.ms_progress >= m.target and um.achieved_at is null))::int,
             (count(*) filter (where um.achieved_at is not null))::int
        from public.users usr
        cross join lateral private.milestone_progress(usr.id, null) p
        join public.milestones m on m.id = p.ms_id and m.active
        left join public.user_milestones um on um.user_id = usr.id and um.milestone_id = m.id
       where usr.deleted_at is null
       group by m.id, m.sort
       order by m.sort;
    return;
  end if;

  for u in select id from public.users where deleted_at is null loop
    begin
      perform private.evaluate_milestones(u.id, null, true);
    exception when others then
      v_failed := v_failed + 1;
      raise warning 'milestone backfill skipped %: % [%]', u.id, sqlerrm, sqlstate;
    end;
  end loop;
  if v_failed > 0 then raise warning 'milestone backfill: % accounts skipped', v_failed; end if;

  -- what this run granted: achieved_at is now(), which is this transaction's start
  return query
    select m.id,
           (count(*) filter (where um.achieved_at = now()))::int,
           (count(*) filter (where um.achieved_at < now()))::int
      from public.milestones m
      left join public.user_milestones um on um.milestone_id = m.id and um.achieved_at is not null
     where m.active
     group by m.id, m.sort
     order by m.sort;
end $$;
revoke all on function private.milestone_backfill(boolean) from public, anon, authenticated;

comment on function private.milestone_backfill(boolean) is
  'Catch-up for accounts that predate the milestone engine. Ran once as the migration applied; safe to run again. Dry run by default: select * from private.milestone_backfill(); grant with select * from private.milestone_backfill(false);';

-- Run it. The counts land in the migration's output, one line per milestone.
do $$
declare r record; v_total int := 0;
begin
  for r in select * from private.milestone_backfill(false) loop
    v_total := v_total + r.to_grant;
    raise notice 'milestone backfill: % granted to % people', r.milestone, r.to_grant;
  end loop;
  raise notice 'milestone backfill: % grants in all', v_total;
end $$;
