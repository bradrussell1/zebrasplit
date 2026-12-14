-- ---------------------------------------------------------------------------
-- Wardrobe drop 2: the catalogue.
--
-- 33 new items on top of the 33 from launch: 15 earned through milestones, 11 at
-- $0.99, 3 sold in packs (and singly), and 4 seasonal. Generated from
-- design/zebra/outfits/manifest.json, the same file that generates the art and
-- packages/core's copy; packages/core/test/wardrobe-drop2.test.ts fails when the
-- rows below and the manifest disagree.
--
-- Additive only. No launch item is renamed, repriced or removed, nothing anybody
-- owns is touched, and the tiara stays exactly as it is in production (pack-only,
-- in the Bachelorette pack).
--
-- Milestones, and the grants that hand out the earned items, are the next
-- migration. Until it runs, an earned item is simply out of reach, which is what
-- it has always been for the yellow cap and the party hat.
-- ---------------------------------------------------------------------------

-- 1. Two facts the launch catalogue did not need.
--    `season`: a seasonal item is on sale only while its drop is live.
--    `drop_no`: which release an item arrived in (1 = launch).
alter table public.cosmetics add column if not exists season text;
alter table public.cosmetics add column if not exists drop_no int not null default 1;

do $$ begin
  alter table public.cosmetics add constraint cosmetics_season_known check (season is null or season in ('summer', 'winter'));
exception when duplicate_object then null; end $$;
do $$ begin
  -- only something that is for sale can be seasonal
  alter table public.cosmetics add constraint cosmetics_season_is_paid check (season is null or status = 'paid');
exception when duplicate_object then null; end $$;

-- 2. The launch earn rules take the milestone ids, so the catalogue and the
--    milestone engine share one vocabulary. The items they grant do not change.
update public.cosmetics set earn_rule = 'first_trip_settled' where id = 'cap' and earn_rule = 'first_trip';
update public.cosmetics set earn_rule = 'trips_settled_5' where id = 'party' and earn_rule = 'trips_5';

-- 3. The 33 new items. A paid item's product id follows the launch rule
--    (com.zebrasplit.cosmetic.<id>); an earned item has no product, because an
--    earned item is never sold.
insert into public.cosmetics (id, slot, name, layer, draw_order, clipped, hides_head_slot, status, price_usd, earn_rule, product_id, season, drop_no) values
  ('halo', 'head', 'Halo', 'head', 6, false, false, 'earned', null, 'quick_pay_streak_3', null, null, 2),
  ('sleep_mask', 'head', 'Sleep mask', 'head', 6, false, false, 'earned', null, 'first_nights_split', null, null, 2),
  ('rainbow_beanie', 'head', 'Rainbow beanie', 'head', 6, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.rainbow_beanie', null, 2),
  ('chef_hat', 'head', 'Chef hat', 'head', 6, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.chef_hat', null, 2),
  ('bucket_hat', 'head', 'Bucket hat', 'head', 6, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.bucket_hat', null, 2),
  ('cowboy_hat', 'head', 'Cowboy hat', 'head', 6, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.cowboy_hat', null, 2),
  ('propeller_cap', 'head', 'Propeller cap', 'head', 6, false, false, 'earned', null, 'trips_settled_10', null, null, 2),
  ('flower_crown', 'head', 'Flower crown', 'head', 6, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.flower_crown', null, 2),
  ('holiday_hat', 'head', 'Holiday hat', 'head', 6, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.holiday_hat', 'winter', 2),
  ('beret', 'head', 'Beret', 'head', 6, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.beret', null, 2),
  ('visor', 'head', 'Visor', 'head', 6, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.visor', null, 2),
  ('lightning_pin', 'faceneck', 'Lightning pin', 'throat', 4, false, false, 'earned', null, 'first_quick_pay', null, null, 2),
  ('receipt_scarf', 'faceneck', 'Receipt scarf', 'throat', 4, false, false, 'earned', null, 'first_receipt_scan', null, null, 2),
  ('starter_bandana', 'faceneck', 'Starter bandana', 'throat', 4, false, false, 'earned', null, 'first_dazzle', null, null, 2),
  ('bell_collar', 'faceneck', 'Bell collar', 'throat', 4, false, false, 'earned', null, 'friends_joined_3', null, null, 2),
  ('passport_pouch', 'faceneck', 'Passport pouch', 'throat', 4, false, false, 'earned', null, 'first_foreign_currency', null, null, 2),
  ('lantern', 'faceneck', 'Lantern', 'throat', 4, false, false, 'earned', null, 'first_offline_expense', null, null, 2),
  ('megaphone', 'faceneck', 'Megaphone', 'front', 2, false, false, 'earned', null, 'recruiter', null, null, 2),
  ('monocle', 'faceneck', 'Monocle', 'face', 5, false, false, 'earned', null, 'itemized_splits_10', null, null, 2),
  ('stopwatch', 'faceneck', 'Stopwatch', 'throat', 4, false, false, 'earned', null, 'first_in', null, null, 2),
  ('medal', 'faceneck', 'Medal', 'throat', 4, false, false, 'earned', null, 'herd_paid_48h', null, null, 2),
  ('bow_tie', 'faceneck', 'Bow tie', 'throat', 4, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.bow_tie', null, 2),
  ('snorkel_mask', 'faceneck', 'Snorkel mask', 'face', 5, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.snorkel_mask', 'summer', 2),
  ('camera', 'faceneck', 'Camera', 'throat', 4, false, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.camera', null, 2),
  ('gold_stripe_trim', 'body', 'Gold stripe trim', 'trim', 1, false, false, 'earned', null, 'first_done', null, null, 2),
  ('track_suit', 'body', 'Track suit', 'torso', 1, true, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.track_suit', null, 2),
  ('rainbow_jersey', 'body', 'Rainbow jersey', 'torso', 1, true, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.rainbow_jersey', null, 2),
  ('hawaiian_shirt', 'body', 'Hawaiian shirt', 'torso', 1, true, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.hawaiian_shirt', 'summer', 2),
  ('puffer_vest', 'body', 'Puffer vest', 'torso', 1, true, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.puffer_vest', null, 2),
  ('life_vest', 'body', 'Life vest', 'torso', 1, true, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.life_vest', null, 2),
  ('holiday_sweater', 'body', 'Holiday sweater', 'torso', 1, true, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.holiday_sweater', 'winter', 2),
  ('apron', 'body', 'Apron', 'torso', 1, true, false, 'paid', 0.99, null, 'com.zebrasplit.cosmetic.apron', null, 2),
  ('cape', 'body', 'Cape', 'back', 0, false, false, 'earned', null, 'trips_settled_25', null, null, 2)
on conflict (id) do update set
  slot = excluded.slot, name = excluded.name, layer = excluded.layer, draw_order = excluded.draw_order,
  clipped = excluded.clipped, hides_head_slot = excluded.hides_head_slot, status = excluded.status,
  price_usd = excluded.price_usd, earn_rule = excluded.earn_rule, product_id = excluded.product_id,
  season = excluded.season, drop_no = excluded.drop_no;

-- 4. Packs. The Bachelorette pack gains the flower crown and stays $2.99; the
--    Rainbow pack is new at $1.49. The Jersey and Hat packs are unchanged.
update public.cosmetic_packs
   set item_ids = array_append(item_ids, 'flower_crown')
 where id = 'bachelorette' and not ('flower_crown' = any(item_ids));

insert into public.cosmetic_packs (id, name, price_usd, pack_group, item_ids, product_id) values
  ('rainbow', 'Rainbow pack', 1.49, null, array['rainbow_beanie', 'rainbow_jersey'], 'com.zebrasplit.pack.rainbow')
on conflict (id) do update set
  name = excluded.name, price_usd = excluded.price_usd, pack_group = excluded.pack_group,
  item_ids = excluded.item_ids, product_id = excluded.product_id, active = true;

-- Whoever already bought the Bachelorette pack gets the crown it now contains.
-- Restore Purchases would hand it over anyway (grant_purchase re-reads the pack);
-- this just means nobody has to think of pressing it.
insert into public.user_cosmetics (user_id, cosmetic_id, source)
select p.user_id, 'flower_crown', 'purchase'
  from public.purchases p
 where p.product_id = 'com.zebrasplit.pack.bachelorette'
on conflict (user_id, cosmetic_id) do nothing;

-- 5. The same guards the launch migrations used, run again over the bigger catalogue.
do $$
declare bad text;
begin
  select string_agg(distinct i, ', ') into bad
    from public.cosmetic_packs p, unnest(p.item_ids) as i
   where p.active and not exists (select 1 from public.cosmetics c where c.id = i);
  if bad is not null then raise exception 'pack lists unknown cosmetics: %', bad; end if;

  select string_agg(id, ', ') into bad from public.cosmetics where (status = 'paid') <> (product_id is not null);
  if bad is not null then raise exception 'paid items without a product, or a product on something not for sale: %', bad; end if;

  -- an earned item is never sold: no price, no product, and it is in no pack
  select string_agg(c.id, ', ') into bad from public.cosmetics c
   where c.status = 'earned'
     and (c.price_usd is not null or c.product_id is not null
          or exists (select 1 from public.cosmetic_packs p where p.active and c.id = any(p.item_ids)));
  if bad is not null then raise exception 'earned items that can be bought: %', bad; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Seasons
--
-- A window is a month-day pair in one time zone, and it lives in private.config so
-- it can move without a release. The app asks wardrobe_seasons() which drops are
-- live; outside the window the Shop shows "Back next summer" in place of a Buy
-- button. Nothing here stops a grant: grant_purchase() runs after the store has
-- taken the money, so it must never refuse, and anything already owned is kept.
-- ---------------------------------------------------------------------------
insert into private.config (key, value) values
  ('season_timezone', 'America/Los_Angeles'),
  ('season_summer_starts', '06-01'),
  ('season_summer_ends', '08-31'),
  ('season_winter_starts', '12-01'),
  ('season_winter_ends', '01-15')
on conflict (key) do nothing;

create or replace function public.wardrobe_seasons()
returns table (id text, starts text, ends text, live boolean)
language sql stable security definer set search_path = public, private as $$
  with today as (
    select to_char(now() at time zone coalesce(private.config_get('season_timezone'), 'America/Los_Angeles'), 'MM-DD') as md
  ), s as (
    select x.id,
           coalesce(private.config_get('season_' || x.id || '_starts'), x.starts) as starts,
           coalesce(private.config_get('season_' || x.id || '_ends'), x.ends) as ends
      from (values ('summer', '06-01', '08-31'), ('winter', '12-01', '01-15')) as x (id, starts, ends)
  )
  select s.id, s.starts, s.ends,
         -- a window may wrap the new year (Dec 1 to Jan 15)
         case when s.starts <= s.ends then today.md between s.starts and s.ends
              else today.md >= s.starts or today.md <= s.ends end as live
    from s, today;
$$;
revoke all on function public.wardrobe_seasons() from public, anon;
grant execute on function public.wardrobe_seasons() to authenticated;

comment on function public.wardrobe_seasons() is
  'Which seasonal drops are on sale today. Windows are private.config settings (season_<id>_starts / _ends, MM-DD, in season_timezone).';
