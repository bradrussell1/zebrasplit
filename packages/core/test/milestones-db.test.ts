/**
 * The milestone engine, run for real.
 *
 * This loads the two wardrobe drop 2 migrations, unmodified, into an in-process Postgres
 * (PGlite) on top of a cut-down copy of the tables they touch, then does to those tables
 * what the app's RPCs do (insert an expense, set done_at, insert and mark settlements) and
 * checks what the triggers granted. One block per milestone, with the edge cases the build
 * prompt names: undoing Done, a deleted expense, trips where nothing was owed, a late
 * payment, the medal going to every member.
 *
 * It runs on the dev dependency @electric-sql/pglite. If that is ever missing the suite
 * cannot run: on a developer's machine it is skipped with a warning; in CI that is a
 * failure, on purpose, because a database test that quietly passes with no database is
 * worse than none.
 *
 * The fixture below is deliberately small: only the columns and the two existing triggers
 * the engine relies on (the members_guard history, the owner's membership). It is not the
 * production schema, so this proves the engine's logic, not that the migration applies
 * cleanly to production; `supabase db push` against a branch proves that.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COSMETICS, PACKS } from "../src/outfits";

const ROOT = join(__dirname, "../../..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

// a variable specifier, so the bundler does not try to resolve a package that may be absent
const PGLITE = "@electric-sql/pglite";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pglite: any = await import(/* @vite-ignore */ PGLITE).catch(() => null);
if (!pglite) console.warn("milestones-db.test.ts SKIPPED: @electric-sql/pglite is not installed, so the milestone engine's SQL was not run.");

it.runIf(!pglite && !!process.env.CI)("has a database to run the milestone engine against", () => {
  expect.fail("@electric-sql/pglite is not installed, so none of the milestone engine's SQL was run. Add it to packages/core devDependencies: npm install -D @electric-sql/pglite --workspace=@bunktab/core");
});

const q = (s: string | null) => (s === null ? "null" : `'${s.replace(/'/g, "''")}'`);

const FIXTURE = `
create role anon; create role authenticated; create role service_role;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;

create type public.trip_status as enum ('open', 'settled', 'archived');
create type public.member_role as enum ('owner', 'member');
create type public.split_type as enum ('equal', 'exact', 'percent', 'shares', 'nights', 'itemized');
create type public.settlement_status as enum ('pending', 'marked_paid', 'confirmed');
create type public.outfit_slot as enum ('head', 'faceneck', 'body');
create type public.cosmetic_status as enum ('free', 'earned', 'paid', 'pack');
create type public.cosmetic_source as enum ('free', 'purchase', 'earned', 'gift');

create table private.config (key text primary key, value text not null);
create function private.config_get(p_key text) returns text language sql stable as $$ select value from private.config where key = p_key $$;
create function private.mark_internal() returns void language sql as $$ select set_config('checkm8.internal', '1', true); $$;
create function public.is_admin() returns boolean language sql stable as $$ select false $$;

create table public.users (id uuid primary key default gen_random_uuid(), display_name text, created_at timestamptz not null default now(), deleted_at timestamptz);
create table public.trips (
  id uuid primary key default gen_random_uuid(), title text not null default 'trip', base_currency char(3) not null default 'USD',
  status public.trip_status not null default 'open', closeout_override_by uuid, closeout_override_at timestamptz, settled_at timestamptz,
  last_activity_at timestamptz not null default now(), created_by uuid not null references public.users (id), created_at timestamptz not null default now());
create table public.trip_members (
  trip_id uuid not null references public.trips (id) on delete cascade, user_id uuid not null references public.users (id) on delete cascade,
  role public.member_role not null default 'member', done_at timestamptz, joined_at timestamptz not null default now(), removed_at timestamptz,
  last_active_at timestamptz not null default now(), primary key (trip_id, user_id));
create table public.receipts (id uuid primary key default gen_random_uuid());
create table public.expenses (
  id uuid primary key default gen_random_uuid(), trip_id uuid not null references public.trips (id) on delete cascade,
  description text not null default 'x', category text not null default 'other', subcategory text,
  amount_cents integer not null default 1000, tip_cents integer not null default 0, currency char(3) not null default 'USD',
  fx_rate numeric(18, 8) not null default 1, base_amount_cents integer not null default 1000,
  split_type public.split_type not null default 'equal', nights integer, receipt_url text,
  receipt_id uuid references public.receipts (id) on delete set null,
  created_by uuid not null references public.users (id), created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), deleted_at timestamptz);
create table public.expense_payers (expense_id uuid references public.expenses (id) on delete cascade, user_id uuid, amount_cents integer, base_amount_cents integer, primary key (expense_id, user_id));
create table public.expense_shares (expense_id uuid references public.expenses (id) on delete cascade, user_id uuid, share_cents integer, base_share_cents integer, nights integer, night_presence boolean[], primary key (expense_id, user_id));
create table public.expense_history (
  id bigserial primary key, trip_id uuid not null references public.trips (id) on delete cascade, expense_id uuid,
  actor_id uuid, action text not null, before_json jsonb, after_json jsonb, at timestamptz not null default now());
create table public.settlements (
  id uuid primary key default gen_random_uuid(), trip_id uuid not null references public.trips (id) on delete cascade,
  from_user uuid not null references public.users (id), to_user uuid not null references public.users (id),
  amount_cents integer not null default 500, status public.settlement_status not null default 'pending',
  marked_at timestamptz, confirmed_at timestamptz, created_at timestamptz not null default now(), unique (trip_id, from_user, to_user));
create table public.client_events (id bigserial primary key, name text not null, props jsonb not null default '{}'::jsonb, platform text, app_version text, anon_id text, at timestamptz not null default now());

-- the wardrobe, as the launch migrations left it
create table public.cosmetics (
  id text primary key, slot public.outfit_slot not null, name text not null, layer text not null, draw_order int not null,
  clipped boolean not null default false, hides_head_slot boolean not null default false, status public.cosmetic_status not null,
  price_usd numeric(5,2), earn_rule text, active boolean not null default true, product_id text,
  constraint cosmetics_price_matches_status check ((status = 'paid' and price_usd is not null) or (status <> 'paid' and price_usd is null)),
  constraint cosmetics_earn_rule_matches_status check ((status = 'earned') = (earn_rule is not null)));
create table public.user_cosmetics (
  user_id uuid not null references public.users (id) on delete cascade, cosmetic_id text not null references public.cosmetics (id) on delete cascade,
  source public.cosmetic_source not null, acquired_at timestamptz not null default now(), gift_from uuid, primary key (user_id, cosmetic_id));
create table public.cosmetic_packs (id text primary key, name text not null, price_usd numeric(5,2) not null, pack_group text, item_ids text[] not null, active boolean not null default true, product_id text);
create table public.purchases (user_id uuid not null references public.users (id) on delete cascade, product_id text not null, store text, acquired_at timestamptz not null default now(), primary key (user_id, product_id));

-- the two existing behaviours the engine leans on
create function public.guard_member_removal() returns trigger language plpgsql as $$
begin
  if new.done_at is distinct from old.done_at then
    insert into public.expense_history (trip_id, actor_id, action, before_json, after_json)
    values (new.trip_id, auth.uid(), case when new.done_at is null then 'done.clear' else 'done.set' end,
            jsonb_build_object('user_id', new.user_id, 'done_at', old.done_at), jsonb_build_object('user_id', new.user_id, 'done_at', new.done_at));
  end if;
  return new;
end $$;
create trigger members_guard before update on public.trip_members for each row execute function public.guard_member_removal();
create function public.add_owner_member() returns trigger language plpgsql as $$
begin
  insert into public.trip_members (trip_id, user_id, role) values (new.id, new.created_by, 'owner') on conflict do nothing;
  return new;
end $$;
create trigger trips_owner after insert on public.trips for each row execute function public.add_owner_member();

-- what save_expense calls
create function public.is_trip_member(p_trip uuid) returns boolean language sql stable as $$ select exists (select 1 from public.trip_members where trip_id = p_trip and user_id = auth.uid() and removed_at is null) $$;
create function public.is_trip_owner(p_trip uuid) returns boolean language sql stable as $$ select exists (select 1 from public.trips where id = p_trip and created_by = auth.uid()) $$;
create function public.notify_expense(p_expense uuid, p_action text) returns void language sql as $$ select $$;
`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;
let counter = 0;

/** Rows from a query. */
async function rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}
async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  return (await rows<T>(sql, params))[0]!;
}
/** Act as this person (auth.uid()), or as the server when null. */
const as = (uid: string | null) => db.query("select set_config('test.uid', $1, false)", [uid ?? ""]);

async function user(): Promise<string> {
  await as(null);
  return (await one<{ id: string }>("insert into public.users (display_name) values ($1) returning id", [`user ${++counter}`])).id;
}
/** A dazzle, started `hoursAgo` hours ago so it clears the one-hour rule by default. */
async function trip(owner: string, opts: { hoursAgo?: number; currency?: string } = {}): Promise<string> {
  // as the server: a signed-in client does not get to choose created_at (tested below)
  await as(null);
  return (await one<{ id: string }>(
    "insert into public.trips (created_by, created_at, base_currency) values ($1, now() - make_interval(hours => $2), $3) returning id",
    [owner, opts.hoursAgo ?? 100, opts.currency ?? "USD"])).id;
}
async function joinTrip(t: string, u: string): Promise<void> {
  await as(u);
  await db.query("insert into public.trip_members (trip_id, user_id) values ($1, $2)", [t, u]);
}
type ExpenseOpts = { split?: string; currency?: string; receipt?: boolean; cents?: number; offline?: { secondsBefore: number } | null };
async function expense(t: string, u: string, o: ExpenseOpts = {}): Promise<string> {
  await as(u);
  const receipt = o.receipt ? (await one<{ id: string }>("insert into public.receipts default values returning id")).id : null;
  return (await one<{ id: string }>(
    `insert into public.expenses (trip_id, created_by, split_type, currency, receipt_id, base_amount_cents, amount_cents, created_offline, client_created_at)
     values ($1, $2, $3::public.split_type, $4, $5, $6, $6, $7, case when $7 then now() - make_interval(secs => $8) end) returning id`,
    [t, u, o.split ?? "equal", o.currency ?? "USD", receipt, o.cents ?? 1000, !!o.offline, o.offline?.secondsBefore ?? 0])).id;
}
/** Tap Done (or have `by` do it to you). `minutesAgo` orders the taps; `at` pins the exact instant. */
async function done(t: string, u: string, opts: { by?: string; minutesAgo?: number; at?: string } = {}): Promise<void> {
  // "First in" goes by the server's clock, and this Postgres keeps time in milliseconds:
  // two taps in the same millisecond are a tie, which is nobody's. Keep the taps apart.
  await new Promise((r) => setTimeout(r, 3));
  await as(opts.by ?? u);
  if (opts.at) await db.query("update public.trip_members set done_at = $3::timestamptz where trip_id = $1 and user_id = $2", [t, u, opts.at]);
  else await db.query("update public.trip_members set done_at = now() - make_interval(mins => $3) where trip_id = $1 and user_id = $2", [t, u, opts.minutesAgo ?? 0]);
}
async function undone(t: string, u: string): Promise<void> {
  await as(u);
  await db.query("update public.trip_members set done_at = null where trip_id = $1 and user_id = $2", [t, u]);
}
/** Draw the plan: one pending payment per pair. Returns their ids. */
async function closeOut(t: string, pairs: [from: string, to: string][], hoursAgo = 0): Promise<string[]> {
  await as(pairs[0]?.[0] ?? null);
  const ids: string[] = [];
  for (const [from, to] of pairs) {
    ids.push((await one<{ id: string }>("insert into public.settlements (trip_id, from_user, to_user) values ($1, $2, $3) returning id", [t, from, to])).id);
  }
  // put the close-out, and these payments' share of it, where the test wants it; only the server may write either
  await db.exec(`begin; select set_config('checkm8.milestones', '1', true);
    update public.trips set close_out_at = now() - make_interval(hours => ${Number(hoursAgo)}) where id = ${q(t)};
    update public.settlements s set planned_at = t.close_out_at from public.trips t where t.id = s.trip_id and s.id in (${ids.map(q).join(", ")});
    commit;`);
  return ids;
}
/** Mark a payment paid, `hoursAfterCloseOut` after the close-out it was planned in. The last one in settles the trip, as mark_settlement does. */
async function pay(settlement: string, hoursAfterCloseOut = 1): Promise<void> {
  const s = await one<{ trip_id: string; from_user: string }>("select trip_id, from_user from public.settlements where id = $1", [settlement]);
  await as(s.from_user);
  await db.query(
    "update public.settlements set status = 'marked_paid', marked_at = planned_at + make_interval(hours => $2) where id = $1", [settlement, hoursAfterCloseOut]);
  await db.query(
    `update public.trips t set status = 'settled', settled_at = now()
      where t.id = $1 and t.status = 'open' and not exists (select 1 from public.settlements x where x.trip_id = t.id and x.status = 'pending')`, [s.trip_id]);
}
/** A whole qualifying trip: everyone joins, one expense, everyone taps Done, the plan is drawn, everyone pays. */
async function settledTrip(owner: string, others: string[], opts: { payHours?: number; payer?: string; closeOutHoursAgo?: number } = {}): Promise<string> {
  const t = await trip(owner);
  for (const u of others) await joinTrip(t, u);
  await expense(t, owner);
  let i = others.length + 1;
  for (const u of [owner, ...others]) await done(t, u, { minutesAgo: i-- });
  const payer = opts.payer ?? others[0]!;
  const to = payer === owner ? others[0]! : owner;
  const [s] = await closeOut(t, [[payer, to]], opts.closeOutHoursAgo ?? 50);
  await pay(s!, opts.payHours ?? 1);
  return t;
}

type State = { progress: number; achieved: boolean; announced: boolean } | null;
async function state(u: string, milestone: string): Promise<State> {
  const r = await rows<{ progress: number; achieved: boolean; announced: boolean }>(
    "select progress, achieved_at is not null as achieved, announced_at is not null as announced from public.user_milestones where user_id = $1 and milestone_id = $2", [u, milestone]);
  return r[0] ?? null;
}
const achieved = async (u: string, m: string) => !!(await state(u, m))?.achieved;
async function owns(u: string, item: string): Promise<string | null> {
  const r = await rows<{ source: string }>("select source from public.user_cosmetics where user_id = $1 and cosmetic_id = $2", [u, item]);
  return r[0]?.source ?? null;
}

describe.skipIf(!pglite)("the milestone engine, against a real Postgres", () => {
  beforeAll(async () => {
    db = new pglite.PGlite();
    await db.exec(FIXTURE);
    // the launch catalogue, from the same generated data the app ships
    const launch = COSMETICS.filter((c) => c.drop === 1);
    await db.exec(`insert into public.cosmetics (id, slot, name, layer, draw_order, clipped, hides_head_slot, status, price_usd, earn_rule, product_id) values ${launch
      .map((c) => `(${q(c.id)}, ${q(c.slot)}, ${q(c.name)}, ${q(c.layer)}, ${c.drawOrder}, ${c.clipped}, ${c.hidesHeadSlot}, ${q(c.status)}, ${c.price ?? "null"}, ${q(c.id === "cap" ? "first_trip" : c.id === "party" ? "trips_5" : null)}, ${c.status === "paid" ? q(`com.zebrasplit.cosmetic.${c.id}`) : "null"})`)
      .join(", ")};`);
    await db.exec(`insert into public.cosmetic_packs (id, name, price_usd, item_ids, product_id) values ${PACKS.filter((p) => p.id !== "rainbow")
      .map((p) => `(${q(p.id)}, ${q(p.name)}, ${p.price}, array[${p.items.filter((i) => i !== "flower_crown").map(q).join(", ")}], ${q(`com.zebrasplit.pack.${p.id}`)})`)
      .join(", ")};`);
    // somebody who bought the Bachelorette pack before it held a flower crown
    const early = await user();
    await db.query("insert into public.purchases (user_id, product_id) values ($1, 'com.zebrasplit.pack.bachelorette')", [early]);
    await db.exec(read("supabase/migrations/20261214000001_wardrobe_drop2_catalog.sql"));
    await db.exec(read("supabase/migrations/20261214000002_milestones.sql"));
  }, 120_000);

  afterAll(async () => { await db?.close(); });

  describe("the catalogue migration", () => {
    it("ends with all 66 items, none of the launch ones changed", async () => {
      expect((await one<{ n: number }>("select count(*)::int as n from public.cosmetics")).n).toBe(66);
      const tiara = await one<{ status: string; earn_rule: string | null }>("select status::text, earn_rule from public.cosmetics where id = 'tiara'");
      expect(tiara).toEqual({ status: "pack", earn_rule: null });
      const prices = await rows<{ id: string }>("select id from public.cosmetics where drop_no = 1 and status = 'paid' and price_usd <> 0.99");
      expect(prices).toEqual([]);
    });

    it("hands the flower crown to people who already own the Bachelorette pack", async () => {
      const got = await rows("select 1 from public.user_cosmetics uc join public.purchases p on p.user_id = uc.user_id where uc.cosmetic_id = 'flower_crown' and uc.source = 'purchase'");
      expect(got).toHaveLength(1);
    });

    it("says which seasonal drops are live", async () => {
      const seasons = await rows<{ id: string; starts: string; ends: string; live: boolean }>("select * from public.wardrobe_seasons() order by id");
      expect(seasons.map((s) => [s.id, s.starts, s.ends])).toEqual([["summer", "06-01", "08-31"], ["winter", "12-01", "01-15"]]);
      for (const s of seasons) expect(typeof s.live).toBe("boolean");
      // moving a window is a settings change, not a release
      await db.query("update private.config set value = '01-01' where key = 'season_summer_starts'");
      await db.query("update private.config set value = '12-31' where key = 'season_summer_ends'");
      expect((await one<{ live: boolean }>("select live from public.wardrobe_seasons() where id = 'summer'")).live).toBe(true);
    });
  });

  describe("first_expense", () => {
    it("is achieved by the first saved expense, grants nothing, and never asks for an overlay", async () => {
      const u = await user(); const t = await trip(u);
      expect(await state(u, "first_expense")).toBeNull();
      await expense(t, u);
      expect(await state(u, "first_expense")).toEqual({ progress: 1, achieved: true, announced: true });
    });
  });

  describe("first_dazzle", () => {
    it("goes to whoever starts a dazzle, at the membership insert", async () => {
      const u = await user(); await trip(u);
      expect(await state(u, "first_dazzle")).toEqual({ progress: 1, achieved: true, announced: false });
      expect(await owns(u, "starter_bandana")).toBe("earned");
    });
    it("goes to an invitee who joins, too", async () => {
      const owner = await user(); const guest = await user(); const t = await trip(owner);
      expect(await owns(guest, "starter_bandana")).toBeNull();
      await joinTrip(t, guest);
      expect(await owns(guest, "starter_bandana")).toBe("earned");
    });
  });

  describe("first_receipt_scan", () => {
    it("needs an expense that came from a scan; a typed one does not count", async () => {
      const u = await user(); const t = await trip(u);
      await expense(t, u);
      expect(await achieved(u, "first_receipt_scan")).toBe(false);
      await expense(t, u, { receipt: true });
      expect(await achieved(u, "first_receipt_scan")).toBe(true);
      expect(await owns(u, "receipt_scarf")).toBe("earned");
    });
    it("does not take a split type as evidence: itemized with no receipt is not a scan", async () => {
      const u = await user(); const t = await trip(u);
      for (let i = 0; i < 10; i++) await expense(t, u, { split: "itemized" });
      expect(await achieved(u, "first_receipt_scan")).toBe(false);
      expect(await state(u, "itemized_splits_10")).toBeNull();
      expect(await owns(u, "monocle")).toBeNull();
    });
    it("derives the source: nobody can write it", async () => {
      const u = await user(); const t = await trip(u);
      const e = await expense(t, u, { receipt: true });
      expect((await one<{ source: string }>("select source from public.expenses where id = $1", [e])).source).toBe("receipt_scan");
      await expect(db.query("update public.expenses set source = 'manual' where id = $1", [e])).rejects.toThrow();
    });
  });

  describe("first_done", () => {
    it("is the first tap of Done, and is kept when Done is undone", async () => {
      const u = await user(); const t = await trip(u);
      expect(await achieved(u, "first_done")).toBe(false);
      await done(t, u);
      expect(await owns(u, "gold_stripe_trim")).toBe("earned");
      await undone(t, u);
      expect(await achieved(u, "first_done")).toBe(true);
      expect(await owns(u, "gold_stripe_trim")).toBe("earned");
    });
    it("is not earned by an owner's force close-out: that is the owner's tap, not yours", async () => {
      const owner = await user(); const guest = await user(); const t = await trip(owner);
      await joinTrip(t, guest);
      await done(t, guest, { by: owner });
      expect(await achieved(guest, "first_done")).toBe(false);
    });
    it("is kept when a late expense withdraws the stripe", async () => {
      const u = await user(); const other = await user(); const t = await trip(u);
      await joinTrip(t, other);
      await done(t, u);
      await db.query("update public.trip_members set done_at = null where trip_id = $1", [t]);   // what expenses_reset_done does
      expect(await owns(u, "gold_stripe_trim")).toBe("earned");
    });
  });

  describe("friends_joined_3", () => {
    it("counts different people who joined a dazzle you started and took part", async () => {
      const me = await user(); const t = await trip(me);
      const [a, b, c, idle] = [await user(), await user(), await user(), await user()];
      for (const f of [a, b, c, idle]) await joinTrip(t, f);
      expect(await state(me, "friends_joined_3")).toBeNull();   // joining alone is not taking part
      await expense(t, a);
      await expense(t, b);
      expect(await state(me, "friends_joined_3")).toEqual({ progress: 2, achieved: false, announced: false });
      await done(t, c);   // tapping Done counts as taking part
      expect(await state(me, "friends_joined_3")).toEqual({ progress: 3, achieved: true, announced: false });
      expect(await owns(me, "bell_collar")).toBe("earned");
    });
    it("counts the same friend once across two dazzles", async () => {
      const me = await user(); const f = await user();
      for (let i = 0; i < 3; i++) { const t = await trip(me); await joinTrip(t, f); await expense(t, f); }
      expect((await state(me, "friends_joined_3"))?.progress).toBe(1);
    });
    it("does not count someone the owner force-closed", async () => {
      const me = await user(); const t = await trip(me);
      const fs = [await user(), await user(), await user()];
      for (const f of fs) { await joinTrip(t, f); await done(t, f, { by: me }); }
      expect(await state(me, "friends_joined_3")).toBeNull();
    });
    it("drops back when a friend's only expense is deleted, until it is achieved", async () => {
      const me = await user(); const f = await user(); const t = await trip(me);
      await joinTrip(t, f);
      const e = await expense(t, f);
      expect((await state(me, "friends_joined_3"))?.progress).toBe(1);
      await as(f);
      await db.query("update public.expenses set deleted_at = now() where id = $1", [e]);
      expect((await state(me, "friends_joined_3"))?.progress).toBe(0);
    });
  });

  describe("recruiter", () => {
    it("is earned when someone who arrived through your dazzle starts one that somebody joins", async () => {
      const me = await user(); const friend = await user(); const third = await user();
      const mine = await trip(me);
      await joinTrip(mine, friend);
      expect((await one<{ a: string }>("select acquisition_trip_id as a from public.users where id = $1", [friend])).a).toBe(mine);
      const theirs = await trip(friend);
      expect(await achieved(me, "recruiter")).toBe(false);   // a dazzle of one is not a dazzle yet
      await joinTrip(theirs, third);
      expect(await achieved(me, "recruiter")).toBe(true);
      expect(await owns(me, "megaphone")).toBe("earned");
    });
    it("is not earned for someone who had already started a dazzle of their own", async () => {
      const me = await user(); const veteran = await user(); const third = await user();
      await trip(veteran);   // their first dazzle was their own
      const mine = await trip(me);
      await joinTrip(mine, veteran);
      const later = await trip(veteran);
      await joinTrip(later, third);
      expect(await achieved(me, "recruiter")).toBe(false);
    });
  });

  describe("herd_paid_48h", () => {
    it("goes to every member, payers and payees alike, when all pay within 48 hours", async () => {
      const [a, b, c] = [await user(), await user(), await user()];
      await settledTrip(a, [b, c], { payHours: 47 });
      for (const u of [a, b, c]) expect(await owns(u, "medal"), u).toBe("earned");
    });
    it("is not earned when the last payment lands after 48 hours", async () => {
      const [a, b, c] = [await user(), await user(), await user()];
      await settledTrip(a, [b, c], { payHours: 49, closeOutHoursAgo: 60 });
      for (const u of [a, b, c]) expect(await achieved(u, "herd_paid_48h")).toBe(false);
    });
    it("needs three members", async () => {
      const [a, b] = [await user(), await user()];
      await settledTrip(a, [b], { payHours: 1 });
      expect(await achieved(a, "herd_paid_48h")).toBe(false);
    });
  });

  describe("itemized_splits_10", () => {
    it("counts receipts split by item, shows progress, and unlocks on the tenth", async () => {
      const u = await user(); const t = await trip(u);
      const ids: string[] = [];
      for (let i = 0; i < 9; i++) ids.push(await expense(t, u, { split: "itemized", receipt: true }));
      expect(await state(u, "itemized_splits_10")).toEqual({ progress: 9, achieved: false, announced: false });
      // a deleted expense comes off the count: recomputed, never incremented
      await db.query("update public.expenses set deleted_at = now() where id = $1", [ids[0]]);
      expect((await state(u, "itemized_splits_10"))?.progress).toBe(8);
      await expense(t, u, { split: "itemized", receipt: true });
      expect((await state(u, "itemized_splits_10"))?.progress).toBe(9);
      await expense(t, u, { split: "itemized", receipt: true });
      expect(await state(u, "itemized_splits_10")).toEqual({ progress: 10, achieved: true, announced: false });
      expect(await owns(u, "monocle")).toBe("earned");
      // achieved stays achieved, whatever happens to the rows afterwards
      await db.query("update public.expenses set deleted_at = now() where trip_id = $1", [t]);
      expect(await state(u, "itemized_splits_10")).toEqual({ progress: 10, achieved: true, announced: false });
      expect(await owns(u, "monocle")).toBe("earned");
    });
  });

  describe("first_nights_split", () => {
    it("is a stay split by nights", async () => {
      const u = await user(); const t = await trip(u);
      await expense(t, u, { split: "equal" });
      expect(await achieved(u, "first_nights_split")).toBe(false);
      await expense(t, u, { split: "nights" });
      expect(await owns(u, "sleep_mask")).toBe("earned");
    });
  });

  describe("first_foreign_currency", () => {
    it("is an expense in a currency other than the dazzle's", async () => {
      const u = await user(); const t = await trip(u, { currency: "USD" });
      await expense(t, u, { currency: "USD" });
      expect(await achieved(u, "first_foreign_currency")).toBe(false);
      await expense(t, u, { currency: "MXN" });
      expect(await owns(u, "passport_pouch")).toBe("earned");
    });
    it("is relative to the dazzle: euros on a euro dazzle are not foreign", async () => {
      const u = await user(); const t = await trip(u, { currency: "EUR" });
      await expense(t, u, { currency: "EUR" });
      expect(await achieved(u, "first_foreign_currency")).toBe(false);
    });
  });

  describe("first_offline_expense", () => {
    it("needs the offline flag and at least a minute between the phone and the server", async () => {
      const u = await user(); const t = await trip(u);
      await expense(t, u, { offline: { secondsBefore: 30 } });
      expect(await achieved(u, "first_offline_expense")).toBe(false);
      await expense(t, u, { offline: null });
      expect(await achieved(u, "first_offline_expense")).toBe(false);
      await expense(t, u, { offline: { secondsBefore: 61 } });
      expect(await owns(u, "lantern")).toBe("earned");
    });
    it("is written by save_expense from what the app sends, and only on a new expense", async () => {
      const u = await user(); const t = await trip(u);
      await as(u);
      const payload = (extra: object) => JSON.stringify({
        trip_id: t, description: "tacos", category: "dining", amount_cents: 1000, currency: "USD",
        payers: [{ user_id: u, amount_cents: 1000 }], shares: [{ user_id: u, share_cents: 1000 }], ...extra,
      });
      const long = new Date(Date.now() - 5 * 60_000).toISOString();
      const plain = (await one<{ id: string }>("select public.save_expense($1::jsonb) as id", [payload({})])).id;
      expect(await one("select created_offline, client_created_at from public.expenses where id = $1", [plain])).toEqual({ created_offline: false, client_created_at: null });
      // a clock that cannot be read must not stop the save
      const odd = (await one<{ id: string }>("select public.save_expense($1::jsonb) as id", [payload({ created_offline: true, client_created_at: "yesterday-ish" })])).id;
      expect((await one<{ created_offline: boolean }>("select created_offline from public.expenses where id = $1", [odd])).created_offline).toBe(false);
      expect(await achieved(u, "first_offline_expense")).toBe(false);
      const queued = (await one<{ id: string }>("select public.save_expense($1::jsonb) as id", [payload({ created_offline: true, client_created_at: long })])).id;
      expect((await one<{ created_offline: boolean }>("select created_offline from public.expenses where id = $1", [queued])).created_offline).toBe(true);
      expect(await owns(u, "lantern")).toBe("earned");
    });
  });

  describe("first_in", () => {
    it("goes to the first to tap Done, but only once the whole trip is done", async () => {
      const [a, b, c] = [await user(), await user(), await user()];
      const t = await trip(a);
      await joinTrip(t, b); await joinTrip(t, c);
      await done(t, b, { minutesAgo: 30 });
      await done(t, a, { minutesAgo: 20 });
      expect(await achieved(b, "first_in")).toBe(false);   // not at the tap
      await done(t, c, { minutesAgo: 10 });
      expect(await owns(b, "stopwatch")).toBe("earned");
      expect(await achieved(a, "first_in")).toBe(false);
      expect(await achieved(c, "first_in")).toBe(false);
    });
    it("needs three members", async () => {
      const [a, b] = [await user(), await user()];
      const t = await trip(a);
      await joinTrip(t, b);
      await done(t, a, { minutesAgo: 5 }); await done(t, b);
      expect(await achieved(a, "first_in")).toBe(false);
    });
    it("is nobody's when the owner force-closes everyone at once", async () => {
      const [a, b, c] = [await user(), await user(), await user()];
      const t = await trip(a);
      await joinTrip(t, b); await joinTrip(t, c);
      // force_close_out stamps every remaining member in one transaction, so with one now()
      await as(a);
      await db.exec(`begin; update public.trip_members set done_at = now() where trip_id = ${q(t)}; commit;`);
      for (const u of [a, b, c]) expect(await achieved(u, "first_in")).toBe(false);
    });
    it("goes by the server's record of the tap, not a done_at an owner wrote for themselves", async () => {
      const [a, b, c] = [await user(), await user(), await user()];
      const t = await trip(a);
      await joinTrip(t, b); await joinTrip(t, c);
      await done(t, b);
      await done(t, c);
      // the owner taps last, but writes a done_at from yesterday
      await done(t, a, { at: "2026-12-01T12:00:00Z" });
      expect(await achieved(a, "first_in")).toBe(false);
      expect(await owns(b, "stopwatch")).toBe("earned");
    });
  });

  describe("first_quick_pay", () => {
    it("is paying within 24 hours of close-out", async () => {
      const [a, b] = [await user(), await user()];
      await settledTrip(a, [b], { payHours: 23 });
      expect(await owns(b, "lightning_pin")).toBe("earned");
      expect(await achieved(a, "first_quick_pay")).toBe(false);   // the payee paid nothing
    });
    it("is not earned by a payment after 24 hours", async () => {
      const [a, b] = [await user(), await user()];
      await settledTrip(a, [b], { payHours: 25 });
      expect(await achieved(b, "first_quick_pay")).toBe(false);
    });
  });

  describe("a late expense that reopens a trip", () => {
    it("does not turn a slow payment into a fast one when the plan is drawn again", async () => {
      const [owner, alice, carol] = [await user(), await user(), await user()];
      const t = await trip(owner, { hoursAgo: 400 });
      await joinTrip(t, alice); await joinTrip(t, carol);
      await expense(t, owner);
      for (const u of [owner, alice, carol]) await done(t, u);
      // the plan is drawn ten days ago; Alice pays five days later
      const [first] = await closeOut(t, [[alice, owner]], 240);
      await pay(first!, 120);
      expect(await achieved(alice, "first_quick_pay")).toBe(false);
      // Carol adds a late expense: the trip reopens, every stripe is withdrawn, the plan is drawn again today
      await as(null);
      await db.query("update public.trips set status = 'open', settled_at = null where id = $1", [t]);
      await expense(t, carol);
      expect((await one<{ c: string | null }>("select close_out_at as c from public.trips where id = $1", [t])).c).toBeNull();
      for (const u of [owner, alice, carol]) { await undone(t, u); await done(t, u); }
      const [second] = await closeOut(t, [[carol, owner]], 0);
      await pay(second!, 0);
      // Carol paid at once and earns it; Alice's five days are still five days
      expect(await owns(carol, "lightning_pin")).toBe("earned");
      expect(await achieved(alice, "first_quick_pay")).toBe(false);
      expect((await state(alice, "quick_pay_streak_3"))?.progress ?? 0).toBe(0);
      // and the herd did not all pay within 48 hours, whatever the new plan's date says
      for (const u of [owner, alice, carol]) expect(await achieved(u, "herd_paid_48h")).toBe(false);
    });
    it("stamps each payment with the close-out it was planned in", async () => {
      const [a, b] = [await user(), await user()]; const t = await trip(a);
      await joinTrip(t, b);
      await as(a);
      const s = (await one<{ id: string }>("insert into public.settlements (trip_id, from_user, to_user) values ($1, $2, $3) returning id", [t, b, a])).id;
      const r = await one<{ same: boolean }>("select s.planned_at = t.close_out_at as same from public.settlements s join public.trips t on t.id = s.trip_id where s.id = $1", [s]);
      expect(r.same).toBe(true);
    });
  });

  describe("quick_pay_streak_3", () => {
    it("is three fast payments in a row, and trips where nothing was owed neither count nor break it", async () => {
      const [me, friend] = [await user(), await user()];
      await settledTrip(friend, [me], { payer: me, payHours: 2, closeOutHoursAgo: 90 });
      await settledTrip(friend, [me], { payer: me, payHours: 2, closeOutHoursAgo: 80 });
      expect(await state(me, "quick_pay_streak_3")).toEqual({ progress: 2, achieved: false, announced: false });
      // a trip where I was owed money rather than owing it
      await settledTrip(me, [friend], { payer: friend, payHours: 40, closeOutHoursAgo: 70 });
      expect((await state(me, "quick_pay_streak_3"))?.progress).toBe(2);
      await settledTrip(friend, [me], { payer: me, payHours: 2, closeOutHoursAgo: 60 });
      expect(await state(me, "quick_pay_streak_3")).toEqual({ progress: 3, achieved: true, announced: false });
      expect(await owns(me, "halo")).toBe("earned");
    });
    it("goes back to zero on a late payment", async () => {
      const [me, friend] = [await user(), await user()];
      await settledTrip(friend, [me], { payer: me, payHours: 2, closeOutHoursAgo: 90 });
      await settledTrip(friend, [me], { payer: me, payHours: 2, closeOutHoursAgo: 80 });
      expect((await state(me, "quick_pay_streak_3"))?.progress).toBe(2);
      await settledTrip(friend, [me], { payer: me, payHours: 30, closeOutHoursAgo: 70 });
      expect((await state(me, "quick_pay_streak_3"))?.progress).toBe(0);
      await settledTrip(friend, [me], { payer: me, payHours: 2, closeOutHoursAgo: 60 });
      expect((await state(me, "quick_pay_streak_3"))?.progress).toBe(1);
      expect(await achieved(me, "quick_pay_streak_3")).toBe(false);
    });
  });

  describe("the trip ladder: first_trip_settled, trips_settled_5, _10, _25", () => {
    it("grants the yellow cap for the first qualifying settled trip, to every member", async () => {
      const [a, b] = [await user(), await user()];
      await settledTrip(a, [b]);
      for (const u of [a, b]) {
        expect(await owns(u, "cap"), u).toBe("earned");
        expect((await state(u, "trips_settled_5"))?.progress).toBe(1);
      }
    });

    it("does not count a trip of one", async () => {
      const a = await user(); const t = await trip(a);
      await expense(t, a); await done(t, a);
      await db.query("update public.trips set status = 'settled', settled_at = now() where id = $1", [t]);
      expect(await achieved(a, "first_trip_settled")).toBe(false);
    });
    it("does not count a trip with no expense over zero", async () => {
      const [a, b] = [await user(), await user()]; const t = await trip(a);
      await joinTrip(t, b);
      await expense(t, a, { cents: 0 });
      await done(t, a); await done(t, b);
      const [s] = await closeOut(t, [[b, a]], 10);
      await pay(s!);
      expect(await achieved(a, "first_trip_settled")).toBe(false);
    });
    it("does not count a trip where someone never tapped Done", async () => {
      const [a, b] = [await user(), await user()]; const t = await trip(a);
      await joinTrip(t, b);
      await expense(t, a); await done(t, a);
      const [s] = await closeOut(t, [[b, a]], 10);
      await pay(s!);
      expect(await achieved(a, "first_trip_settled")).toBe(false);
    });
    it("does not count a trip with a payment still pending", async () => {
      const [a, b, c] = [await user(), await user(), await user()]; const t = await trip(a);
      await joinTrip(t, b); await joinTrip(t, c);
      await expense(t, a);
      for (const u of [a, b, c]) await done(t, u);
      const [s1] = await closeOut(t, [[b, a], [c, a]], 10);
      await pay(s1!);
      expect(await achieved(a, "first_trip_settled")).toBe(false);
    });
    it("does not count a trip closed out within an hour of being made", async () => {
      const [a, b] = [await user(), await user()];
      const t = await trip(a, { hoursAgo: 0 });
      await joinTrip(t, b);
      await expense(t, a); await done(t, a); await done(t, b);
      const [s] = await closeOut(t, [[b, a]], 0);
      await pay(s!, 0);
      expect(await achieved(a, "first_trip_settled")).toBe(false);
    });

    it("climbs: the party hat at 5, the propeller cap at 10, the cape at 25", async () => {
      const [a, b] = [await user(), await user()];
      for (let i = 1; i <= 25; i++) {
        await settledTrip(a, [b]);
        if (i === 4) { expect(await owns(a, "party")).toBeNull(); expect((await state(a, "trips_settled_5"))?.progress).toBe(4); }
        if (i === 5) { expect(await owns(a, "party")).toBe("earned"); expect((await state(a, "trips_settled_10"))?.progress).toBe(5); }
        if (i === 9) expect(await owns(a, "propeller_cap")).toBeNull();
        if (i === 10) expect(await owns(a, "propeller_cap")).toBe("earned");
        if (i === 24) { expect(await owns(a, "cape")).toBeNull(); expect((await state(a, "trips_settled_25"))?.progress).toBe(24); }
      }
      expect(await owns(a, "cape")).toBe("earned");
      expect(await owns(b, "cape")).toBe("earned");
    }, 120_000);
  });

  describe("first_gift_sent", () => {
    it("is registered with the tiara as its reward, switched off, and produces no row and no tiara", async () => {
      expect(await one("select active, reward_item_id from public.milestones where id = 'first_gift_sent'")).toEqual({ active: false, reward_item_id: "tiara" });
      expect((await one<{ n: number }>("select count(*)::int as n from public.user_milestones where milestone_id = 'first_gift_sent'")).n).toBe(0);
      expect((await one<{ n: number }>("select count(*)::int as n from public.user_cosmetics where cosmetic_id = 'tiara' and source = 'earned'")).n).toBe(0);
    });
  });

  describe("grants", () => {
    it("are idempotent: evaluating again grants nothing twice", async () => {
      const u = await user(); await trip(u);
      const before = (await one<{ n: number }>("select count(*)::int as n from public.client_events where name = 'milestone_achieved' and props->>'milestone_id' = 'first_dazzle'")).n;
      expect((await one<{ n: number }>("select private.evaluate_milestones($1) as n", [u])).n).toBe(0);
      expect((await one<{ n: number }>("select private.evaluate_milestones($1) as n", [u])).n).toBe(0);
      expect((await one<{ n: number }>("select count(*)::int as n from public.user_cosmetics where user_id = $1 and cosmetic_id = 'starter_bandana'", [u])).n).toBe(1);
      const after = (await one<{ n: number }>("select count(*)::int as n from public.client_events where name = 'milestone_achieved' and props->>'milestone_id' = 'first_dazzle'")).n;
      expect(after).toBe(before);
    });

    it("log milestone_achieved with the milestone and the item, and no user", async () => {
      const e = await one<{ props: Record<string, unknown>; anon_id: string | null }>("select props, anon_id from public.client_events where name = 'milestone_achieved' and props->>'milestone_id' = 'first_dazzle' limit 1");
      expect(e.props).toMatchObject({ milestone_id: "first_dazzle", item_id: "starter_bandana", backfill: false });
      expect(e.anon_id).toBeNull();
    });

    it("skip a deleted account", async () => {
      const u = await user();
      await db.query("update public.users set deleted_at = now() where id = $1", [u]);
      await trip(u);
      expect(await state(u, "first_dazzle")).toBeNull();
    });

    it("backfill: a person whose history predates the engine gets everything they had earned", async () => {
      const [a, b] = [await user(), await user()];
      await db.exec("alter table public.trips disable trigger user; alter table public.trip_members disable trigger user; alter table public.expenses disable trigger user; alter table public.settlements disable trigger user;");
      try {
        const t = (await one<{ id: string }>("insert into public.trips (created_by, created_at, status, settled_at, close_out_at) values ($1, now() - interval '9 days', 'settled', now() - interval '6 days', now() - interval '7 days') returning id", [a])).id;
        await db.query("insert into public.trip_members (trip_id, user_id, role, done_at) values ($1, $2, 'owner', now() - interval '8 days'), ($1, $3, 'member', now() - interval '8 days')", [t, a, b]);
        await db.query("insert into public.expense_history (trip_id, actor_id, action, after_json) values ($1, $2, 'done.set', jsonb_build_object('user_id', $4::text)), ($1, $3, 'done.set', jsonb_build_object('user_id', $5::text))", [t, a, b, a, b]);
        await db.query("insert into public.expenses (trip_id, created_by, split_type) values ($1, $2, 'nights')", [t, a]);
        await db.query("insert into public.settlements (trip_id, from_user, to_user, status, marked_at) values ($1, $2, $3, 'marked_paid', now() - interval '6 days 20 hours')", [t, b, a]);
      } finally {
        await db.exec("alter table public.trips enable trigger user; alter table public.trip_members enable trigger user; alter table public.expenses enable trigger user; alter table public.settlements enable trigger user;");
      }
      expect(await state(a, "first_dazzle")).toBeNull();
      expect((await one<{ n: number }>("select private.evaluate_milestones($1, null, true) as n", [a])).n).toBeGreaterThanOrEqual(5);
      await db.query("select private.evaluate_milestones($1, null, true)", [b]);
      for (const item of ["starter_bandana", "gold_stripe_trim", "sleep_mask", "cap"]) expect(await owns(a, item), item).toBe("earned");
      for (const item of ["starter_bandana", "gold_stripe_trim", "cap", "lightning_pin"]) expect(await owns(b, item), item).toBe("earned");
      const e = await one<{ props: Record<string, unknown> }>("select props from public.client_events where name = 'milestone_achieved' order by id desc limit 1");
      expect(e.props.backfill).toBe(true);
    });
  });

  describe("the backfill job", () => {
    it("says what it would grant without granting it, then grants it, once", async () => {
      const [a, b] = [await user(), await user()];
      await db.exec("alter table public.trips disable trigger user; alter table public.trip_members disable trigger user;");
      try {
        const t = (await one<{ id: string }>("insert into public.trips (created_by) values ($1) returning id", [a])).id;
        await db.query("insert into public.trip_members (trip_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'member')", [t, a, b]);
      } finally {
        await db.exec("alter table public.trips enable trigger user; alter table public.trip_members enable trigger user;");
      }
      type Row = { milestone: string; to_grant: number; already_achieved: number };
      const dry = await rows<Row>("select * from private.milestone_backfill()");
      expect(dry.find((r) => r.milestone === "first_dazzle")!.to_grant).toBe(2);
      expect(dry.map((r) => r.milestone)).not.toContain("first_gift_sent");
      expect(await state(a, "first_dazzle")).toBeNull();   // a dry run writes nothing
      expect(await owns(a, "starter_bandana")).toBeNull();

      const real = await rows<Row>("select * from private.milestone_backfill(false)");
      expect(real.find((r) => r.milestone === "first_dazzle")!.to_grant).toBe(2);
      expect(await owns(a, "starter_bandana")).toBe("earned");
      expect(await owns(b, "starter_bandana")).toBe("earned");

      const again = await rows<Row>("select * from private.milestone_backfill()");
      expect(again.every((r) => r.to_grant === 0)).toBe(true);
      expect((await one<{ n: number }>("select count(*)::int as n from public.user_cosmetics where user_id = $1 and cosmetic_id = 'starter_bandana'", [a])).n).toBe(1);
    });
  });

  describe("what a client can and cannot do", () => {
    it("announces its own achieved milestones once, and nobody else's", async () => {
      const [u, other] = [await user(), await user()];
      await trip(u); await trip(other);
      await as(u);
      expect((await one<{ n: number }>("select public.announce_milestones(array['first_dazzle', 'first_done']) as n")).n).toBe(1);   // first_done is not achieved
      expect((await one<{ n: number }>("select public.announce_milestones(array['first_dazzle']) as n")).n).toBe(0);
      expect((await state(u, "first_dazzle"))?.announced).toBe(true);
      expect((await state(other, "first_dazzle"))?.announced).toBe(false);
    });

    it("cannot announce without a session", async () => {
      await as(null);
      await expect(db.query("select public.announce_milestones(array['first_dazzle'])")).rejects.toThrow(/sign in/);
    });

    it("cannot set a trip's close-out, though it may still edit the title", async () => {
      const u = await user(); const t = await trip(u);
      await as(u);
      await expect(db.query("update public.trips set close_out_at = now() - interval '3 days' where id = $1", [t])).rejects.toThrow(/set by the server/);
      await db.query("update public.trips set title = 'renamed' where id = $1", [t]);
    });

    it("cannot backdate a trip to get round the one-hour rule, at insert or afterwards", async () => {
      const u = await user();
      await as(u);
      const t = (await one<{ id: string }>("insert into public.trips (created_by, created_at, close_out_at) values ($1, now() - interval '3 days', now() - interval '1 day') returning id", [u])).id;
      const fresh = async () => one<{ recent: boolean; c: string | null }>("select created_at > now() - interval '1 minute' as recent, close_out_at as c from public.trips where id = $1", [t]);
      expect(await fresh()).toEqual({ recent: true, c: null });
      await db.query("update public.trips set created_at = now() - interval '3 days', title = 'older than it looks' where id = $1", [t]);
      expect((await fresh()).recent).toBe(true);
      expect((await one<{ title: string }>("select title from public.trips where id = $1", [t])).title).toBe("older than it looks");
    });

    it("stamps the close-out when the plan is drawn, and clears it when a late expense reopens the trip", async () => {
      const [a, b] = [await user(), await user()]; const t = await trip(a);
      await joinTrip(t, b);
      await expense(t, a);
      const at = async () => (await one<{ c: string | null }>("select close_out_at as c from public.trips where id = $1", [t])).c;
      expect(await at()).toBeNull();
      await as(a);
      await db.query("insert into public.settlements (trip_id, from_user, to_user) values ($1, $2, $3)", [t, b, a]);
      expect(await at()).not.toBeNull();
      await expense(t, b);
      expect(await at()).toBeNull();
    });

    it("never lets a broken evaluation stop an expense from saving", async () => {
      const u = await user(); const t = await trip(u);
      // break the engine on purpose: the function every evaluation calls is gone
      await db.exec("alter function private.milestone_progress(uuid, text[]) rename to milestone_progress_real;");
      try {
        const e = await expense(t, u);
        expect((await one<{ n: number }>("select count(*)::int as n from public.expenses where id = $1", [e])).n).toBe(1);
        await done(t, u);
        expect((await one<{ d: string | null }>("select done_at as d from public.trip_members where trip_id = $1 and user_id = $2", [t, u])).d).not.toBeNull();
      } finally {
        await db.exec("alter function private.milestone_progress_real(uuid, text[]) rename to milestone_progress;");
      }
      expect(await state(u, "first_expense")).toBeNull();
      // and once it is mended, the next event of each kind catches the person up
      await expense(t, u);
      expect(await achieved(u, "first_expense")).toBe(true);
      await undone(t, u); await done(t, u);
      expect(await achieved(u, "first_done")).toBe(true);
    });
  });
});
