# Zebrasplit wardrobe drop 2, milestones and unlock overlay: build prompt for Claude Code

Setup: copy this pack into the repo at `design/reference/wardrobe-drop2/`. Then paste everything below the line into Claude Code, opened at the repo root.

---

You're adding **wardrobe drop 2** to Zebrasplit. That means three things:

1. **33 new outfit items** for the zebra avatar.
2. **A milestone engine** that unlocks 15 of those items for free.
3. **A small unlock overlay** that says "Congrats! You've unlocked {item}".

Zebrasplit is already live on the App Store, so every change has to be additive and safe for existing users.

Read this whole prompt and the files in `design/reference/wardrobe-drop2/` before writing code. Then work through the phases in order.

## 0. Sources of truth

| File | What it controls |
|---|---|
| `wardrobe-catalog.json` | **All 66 items**: the 33 launch items, marked `status: "existing"`, and the 33 drop-2 items, marked `status: "new"`. Each item has its id, name, slot, art mode (bust or full body), how it unlocks, its store chip text and any drawing notes. **This is the data to seed.** |
| `milestones.json` | **All 19 milestones**: 4 that already exist and 15 new ones. Each has its trigger, the exact success condition, its target, its reward item and notes. It also includes the shared definitions and the milestone states. |
| `reference/art/<item_id>.svg` | The drawing of each new item, worn by the base zebra. **This is a drawing reference, not an asset to ship.** |
| `reference/art/_base_bust.svg`, `_base_full_done.svg` | The base zebra with no outfit. Diff each item SVG against these to isolate the item layer. |
| `reference/layers.json` | Each new item's layer markup already separated out. For bust items: `layer`, plus any `defs`. For full-body items: `garment_clipped_to_body`, `behind_body`, `front_before_head` and `stripe_trim`. |
| `reference/Wardrobe-Drop2.dc.html` | The approved wardrobe drop 2 design board: item cards, chips, the milestone ladder, the outfit rules and the mood test. |
| `reference/Herd-System.dc.html` | The launch wardrobe board: slots, outfit rules and the 14-check test. |
| `reference/Closet.dc.html` | The existing Zebra tab, where you try on, buy and gift items. |
| `reference/Unlock-Overlay.dc.html` | The approved unlock overlay. |

**How to read the `.dc.html` boards:**
- `{{holes}}`, `<sc-if>`, `<sc-for>`, `<x-dc>`, `<helmet>` and the `<script type="text/x-dc">` block are the design tool's runtime. Translate them into the app's own React Native components and state. Don't copy them.
- Hex values in the boards map to tokens in `packages/theme`. Use the tokens, not the hex values.

## 1. Ground rules (don't break these)

1. **Reuse the existing zebra component.** That's the design-system zebra in `apps/mobile` (and `apps/web` if the guest view renders avatars) with its outfit slots.
   - **Add the new items as new outfit layers inside that component.** Never hand-draw a zebra on a screen.
   - The reference SVGs show where each item sits. Port their paths into the component's layer format at the component's own scale and stroke weights.
2. **Same three slots:** `head`, `face_neck` and `body`, with one item in each. Don't add a new slot for props.
3. **The anatomy is locked.** Items sit on the zebra and never change its shape.
4. **Stripes still mean Done.** No item may hide the striped barrel, and nothing may look like stripes on a zebra that hasn't tapped Done.
5. **Palette:** ink, cream, volt, pink and blush, plus the four Jersey pack team colors. The Rainbow pack reuses those team colors plus volt and pink. No new colors.
6. **Lenses stay see-through.** Lens tint stays at 55% or less. The new monocle and snorkel mask lenses are under 20%. The mood eyes must always read through them.
7. **No mouths. No logos, flags, real teams or real brands.**
8. **Every item passes the 14-check:** 7 moods (hi, happy, wink, sleepy, starry, love, worried) × 2 renders (bust and full body).
9. **Chip text uses " | " as the separator, never "·".** This applies to every wardrobe chip, launch items included. For example: "Earned | first trip", "Earned | 1st scan".
10. **This is additive only.**
    - Don't rename or remove any existing item id. People already own them.
    - Don't change the prices of existing items.
    - Don't change the four existing milestones' rewards.

## 2. New items: drawing notes by slot

Use `layers.json` for the exact paths. These are the decisions behind the drawings.

**Head (11):**
- **Halo** floats above the ears and never touches them. It comes with two small sparkles.
- **Sleep mask** is pushed up on the forehead, so the eyes stay visible. It has closed-eye lashes printed on the mask.
- **Rainbow beanie** has bands of red, volt, green, blue and purple, a pink cuff and a cream pom.
- **Chef hat**, **bucket hat**, **cowboy hat** and **beret**.
- **Propeller cap** has volt and pink panels.
- **Flower crown** has pink and volt flowers with ink leaves.
- **Holiday hat** is pink with a cream trim and pom.
- **Visor** is a headband with a bill, and the mane tuft shows through it.

**Face & neck (13):**
- Things that hang sit on a neck cord or collar above the bust crop line: the bell collar, passport pouch, lantern (with a soft volt glow), stopwatch, medal and camera.
- **Lightning pin** is a blush badge with a volt bolt, worn on the neck.
- **Receipt scarf** is cream paper with dotted print lines, a torn zigzag tail and a volt "total" line.
- **Starter bandana** is pink with cream dots.
- **Bow tie**.
- **Monocle** sits on the right eye, with a volt-on-ink chain.
- **Snorkel mask** has its tube on the right side.
- **Megaphone** is slung on a strap like the existing bride sash. It's in the face & neck slot but drawn on the full body. On bust renders, show only the strap at the neck.

**Body (9):** track suit, rainbow jersey, Hawaiian shirt, puffer vest, life vest, holiday sweater and apron. Like existing tops, these cover the **chest only**, clipped to the body, so the barrel stripes stay visible.
- **Gold stripe trim** is the body item. It draws volt borders **only around earned stripes** and leg bands, plus a thin volt line along the barrel outline. **If the zebra isn't Done, it draws nothing.** That's deliberate: it can never fake Done status.
- **Cape** renders **behind** the body and tail, with a volt clasp at the neck.

**Existing slot rules still apply.** The hoodie's hood still hides the head slot. Face and neck still share a slot, so the megaphone and a gold chain can't be worn together.

## 3. How items unlock

These come from `unlock.type` in the catalog:

| Type | Count (all 66) | Rule |
|---|---|---|
| `free` | 6 | Owned from day one: pink beanie, joker hat, glasses, sunglasses, zebra tee, scarf. No change here. |
| `earned` | 18 | Granted only by its milestone. **Never sold, gifted or unlocked any other way.** The store shows "Earned \| {milestone}" and a lock until it's earned. |
| `single` | 25 | $0.99 in-app purchase, using the existing store flow. |
| `pack` | 13 | Sold in a pack, and every pack item also sells singly at $0.99. The Jersey pack is unchanged. The **Bachelorette pack** gains the flower crown and stays $2.99. The new **Rainbow pack** is $1.49 for the rainbow beanie and rainbow jersey. |
| `seasonal` | 4 | $0.99, but only while its drop is live. Summer: Hawaiian shirt and snorkel mask. Winter: holiday hat and holiday sweater. Put the windows in remote config. Owners keep their items forever. Outside the window, the store shows "Back next {season}". |

**Store setup:**
- Add the new App Store and Play product ids: 11 singles, 4 seasonal, the Rainbow pack, and singles for the new pack items. Follow the existing naming pattern.
- Put the new items into the existing Shop and Closet grids, grouped by slot.
- **Chip styles:**
  - Earned: ink background with volt text.
  - $0.99: volt background with ink text.
  - Pack: blush background with blushText.
  - Seasonal (new): white background with a 1.5px ink outline.

**Gifting:** earned items can't be gifted. Everything else gifts the way it does now.

**Open question, don't decide it:** the launch board lists the **tiara** in the Bachelorette pack but tags it "Earned | first gift". Leave the tiara exactly as it is in production and raise it in your report.

## 4. Milestone engine

### 4.1 Data

Add these tables via Supabase migrations, with RLS on:

```
milestones        (id text pk, group text, reward_item_id text, target int, active bool, sort int)
user_milestones   (user_id uuid, milestone_id text, progress int, achieved_at timestamptz null,
                   announced_at timestamptz null, primary key (user_id, milestone_id))
inventory         (existing table: add source enum 'free' | 'earned' | 'purchase' | 'gift' if not present)
```

- Seed `milestones` from `milestones.json`, and seed the 33 new items from `wardrobe-catalog.json`.
- If the four existing milestones are already modeled somewhere, migrate them into this table and keep their rewards. Don't duplicate them.
- RLS: users read only their own `user_milestones` rows. Only the server writes them.

### 4.2 How a milestone is evaluated

- **Server-side only**, in a Postgres function or edge function called from the same RPCs that write the triggering data:
  - expense save
  - membership insert
  - done toggle
  - close-out
  - payment marked paid
  - gift purchase
- **Never trust the client** for whether a milestone was achieved.
- **The grant is one transaction:**
  1. Set `user_milestones.achieved_at = now()`.
  2. Insert the inventory row with `source = 'earned'`.

  Make it idempotent with an upsert on the primary key, so retries never double-grant.
- **Counting milestones** update `progress` on each relevant event. Recompute from source data, don't increment blindly, so an edit or delete can't inflate the count. An achieved milestone stays achieved even if the data changes later.
- **Use the definitions in `milestones.json`:**
  - **Qualifying settled trip:**
    - at least 2 members with accounts;
    - at least 1 expense over $0;
    - everyone tapped Done;
    - close-out happened;
    - every payment is paid;
    - close-out was at least 1 hour after the trip was created.

    These thresholds go in remote config.
  - **No dollar triggers.** No milestone depends on how much is spent or owed.
- **Fields to add if they're missing:**
  - `expenses.source`: `manual` or `receipt_scan`.
  - `expenses.split_method`.
  - `expenses.created_offline` and `client_created_at`, sent from the offline queue.
  - `trip_members.done_at`.
  - `trips.close_out_at`.
  - `payments.paid_at`.
  - `profiles.acquisition_trip_id`: the first trip a user ever joined. Backfill it from their earliest membership.
- **Group milestones:** `herd_paid_48h` grants the medal to **every** member of the qualifying trip.

### 4.3 States

There are four states: `locked` → `in_progress` (countable milestones only) → `achieved` → `announced`. They're defined in `milestones.json`. The client gets pending announcements as rows where `achieved_at` is set and `announced_at` is null.

### 4.4 Backfill at launch

Run a one-time backfill job that evaluates all 19 milestones against existing data. Grant whatever people have already earned.

**Overlay rule for backfilled grants:** queue them like any other grant, but if a user has more than 3 pending at once, show the first 3 overlays, mark the rest announced, and add a "+N more in your closet" note to the third overlay.

### 4.5 Where milestones show

On the Account → Zebra tab, add a **Milestones** list grouped as **First trip, The herd, Mastery, Settling, Loyalty**. This matches the ladder card on the Wardrobe-Drop2 board.

Each row has:
- the item art: a silhouette while locked, full color once achieved;
- the item name;
- the trigger copy from `milestones.json`;
- `n / target` for countable milestones;
- a check mark when achieved.

## 5. Unlock overlay

This is the approved design: `reference/Unlock-Overlay.dc.html`.

**Copy** (exactly this, nothing more):
- Title: **"Congrats!"**
- Body: **"You've unlocked {Item name}"**, with the item name in bold ink.
- Buttons: a volt pill **"Wear it now"** and a text button **"Not now"**.

**Layout:**
- **Scrim:** full screen, ink at 50%.
- **Card:** centered, white, 24px side margins, 32px radius, padding `28 24 22`, with the large soft shadow token.
- **Zebra:** a 160px volt circle with a 4px ink ring. The user's own zebra sits in it wearing the new item, rendered by the zebra component:
  - head and face & neck items use the bust;
  - body items, and the megaphone, use the full body;
  - the zebra is in the `happy` mood.

  Add two small sparkles: one pink at top left, one volt at top right.
- **Text:** "Congrats!" is 36px, weight 900, −0.035em. The body line is 18px in inkSoft.
- **Buttons:** "Wear it now" is full width, 52px tall, volt with ink text, weight 800. "Not now" is 44px tall, muted, weight 700.

**Motion** (all of it is off with Reduce Motion):
- The scrim fades in over 200ms.
- The card pops in over 420ms with `cubic-bezier(.3, 1.5, .5, 1)`: scale 0.82, then 1.04, then 1.
- The zebra hops once, 300ms after the card appears.
- 12 confetti bars (8×20, ink, volt and pink) fall once over 1.6s.
- The sparkles twinkle.
- Play the success haptic when the card appears.

**Behavior:**
- Show it when the client sees a pending grant, after the action that triggered it has finished. For example, after the expense sheet closes, or after the Done animation plays.
- **Never show it during a payment handoff.** If the grant arrives while the user is in Venmo, Cash App or PayPal, show it when they return to the app.
- **Queue:** one overlay at a time, in `achieved_at` order. At most 3 per session (see 4.4).
- **"Wear it now"** equips the item in its slot. That replaces whatever was in the slot, and the hoodie rule still applies. It saves immediately, then closes. **"Not now"** just closes. Both set `announced_at`.
- Tapping the scrim does nothing, so nobody dismisses it by accident. The Android back button acts as "Not now".
- **Accessibility:**
  - The overlay is a modal that traps focus.
  - The screen reader announces "Congrats! You've unlocked {item}".
  - Both buttons are at least 44pt tall.
  - The zebra art is hidden from the screen reader.
- **Analytics** (first-party `client_events` only): `milestone_achieved`, plus `unlock_overlay_shown`, `unlock_overlay_wear` and `unlock_overlay_dismiss`, each with `milestone_id` and `item_id`.

## 6. Phases

1. **Art.** Add all 33 layers to the zebra component.
   - Build a dev-only gallery screen that renders every item × 7 moods × bust and full body. That's the 14-check, 462 renders in all.
   - Snapshot-test it.
   - Check it against the reference SVGs and the Wardrobe-Drop2 board.
2. **Catalog and store.** Seed the items, add the product ids, update the Shop and Closet grids and the chips (with " | "), and add the Rainbow pack and seasonal windows.
3. **Engine.** Migrations, the server-side evaluation hooked into the existing RPCs, idempotent grants and the backfill job.
   - Write a unit test for each of the 19 success conditions, including the edge cases:
     - undoing Done;
     - a deleted expense;
     - trips where the user owed nothing don't break the Halo streak;
     - a late payment resets the streak;
     - the medal goes to every member.
4. **Overlay and Milestones list.** Build both, plus the queue and the payment-handoff deferral.
5. **QA:**
   - Run a fresh account through each milestone on a dev build.
   - Run the backfill against a copy of prod data and report how many grants it would make for each milestone.

## 7. Report back

- The files changed and the migrations added.
- The new product ids that need to be created in App Store Connect and Play Console. List them; you can't create them yourself.
- The 14-check gallery screenshots, plus the overlay with a bust item and with a full-body item.
- The backfill dry-run counts for each milestone.
- Any existing milestone whose current logic differs from the shared definitions, and what you did about it.
- Open questions: the tiara, the seasonal windows, and anything in the existing code that conflicts with this prompt.

Work on a new branch, `feature/wardrobe-drop-2`, commit in logical steps and open a PR. Don't ship to production.
