/**
 * Milestones (pure): the 19 things a person can achieve, what each unlocks, how they are
 * grouped on the Zebra tab, and the rules for the unlock overlay's queue. No React, no I/O.
 *
 * Nothing here decides whether a milestone is achieved. That is the database's job
 * (supabase/migrations/20261214000002_milestones.sql): the app reads `user_milestones`
 * and this file tells it how to show what it read. The ids, groups, targets and rewards
 * mirror design/reference/wardrobe-drop2/milestones.json, and test/milestones.test.ts
 * fails if the three ever disagree.
 */
import { cosmeticById, type Outfit } from "./outfits";
import type { CosmeticDef } from "./outfits.generated";

export type MilestoneGroup = "first_trip" | "herd" | "mastery" | "settling" | "loyalty";

/** The order the groups are listed in, and what each is called. */
export const MILESTONE_GROUPS: readonly { id: MilestoneGroup; label: string }[] = [
  { id: "first_trip", label: "First trip" },
  { id: "herd", label: "The herd" },
  { id: "mastery", label: "Mastery" },
  { id: "settling", label: "Settling" },
  { id: "loyalty", label: "Loyalty" },
] as const;

export type MilestoneDef = {
  id: string;
  group: MilestoneGroup;
  /** The item it unlocks, by its production id. Null for a milestone that grants nothing. */
  rewardItemId: string | null;
  /** How many it takes. A target over 1 shows progress as "n / target". */
  target: number;
  /** Off for a milestone whose feature does not exist yet (the first gift). */
  active: boolean;
  /** What to do, said to the person doing it. */
  label: string;
  /** Countable rungs of a ladder stay quiet until the rung before them is reached. */
  showProgressAfter?: string;
};

export const MILESTONES: readonly MilestoneDef[] = [
  { id: "first_expense", group: "first_trip", rewardItemId: null, target: 1, active: true, label: "Add your first expense" },
  { id: "first_dazzle", group: "first_trip", rewardItemId: "starter_bandana", target: 1, active: true, label: "Start your first dazzle" },
  { id: "first_receipt_scan", group: "first_trip", rewardItemId: "receipt_scarf", target: 1, active: true, label: "Scan your first receipt" },
  { id: "first_done", group: "first_trip", rewardItemId: "gold_stripe_trim", target: 1, active: true, label: "Tap Done for the first time" },

  // Off until gifting exists. The tiara can be had both ways: in the Bachelorette pack, as
  // now, and by sending a first gift once that is possible (decided 2026-12-14).
  { id: "first_gift_sent", group: "herd", rewardItemId: "tiara", target: 1, active: false, label: "Send your first gift" },
  { id: "friends_joined_3", group: "herd", rewardItemId: "bell_collar", target: 3, active: true, label: "3 friends join a dazzle you started" },
  { id: "recruiter", group: "herd", rewardItemId: "megaphone", target: 1, active: true, label: "A friend you invited starts their own" },
  { id: "herd_paid_48h", group: "herd", rewardItemId: "medal", target: 1, active: true, label: "Everyone on your trip pays within 48 hours" },

  { id: "itemized_splits_10", group: "mastery", rewardItemId: "monocle", target: 10, active: true, label: "Split 10 receipts by item" },
  { id: "first_nights_split", group: "mastery", rewardItemId: "sleep_mask", target: 1, active: true, label: "Split a stay by nights" },
  { id: "first_foreign_currency", group: "mastery", rewardItemId: "passport_pouch", target: 1, active: true, label: "Log an expense in a second currency" },
  { id: "first_offline_expense", group: "mastery", rewardItemId: "lantern", target: 1, active: true, label: "Log an expense offline" },

  { id: "first_in", group: "settling", rewardItemId: "stopwatch", target: 1, active: true, label: "First on a trip to tap Done" },
  { id: "first_quick_pay", group: "settling", rewardItemId: "lightning_pin", target: 1, active: true, label: "Pay your share within 24 hours" },
  { id: "quick_pay_streak_3", group: "settling", rewardItemId: "halo", target: 3, active: true, label: "Pay within a day, 3 trips in a row" },

  { id: "first_trip_settled", group: "loyalty", rewardItemId: "cap", target: 1, active: true, label: "Settle your first trip" },
  { id: "trips_settled_5", group: "loyalty", rewardItemId: "party", target: 5, active: true, label: "5 trips settled" },
  { id: "trips_settled_10", group: "loyalty", rewardItemId: "propeller_cap", target: 10, active: true, label: "10 trips settled", showProgressAfter: "trips_settled_5" },
  { id: "trips_settled_25", group: "loyalty", rewardItemId: "cape", target: 25, active: true, label: "25 trips settled", showProgressAfter: "trips_settled_10" },
] as const;

const BY_ID = new Map(MILESTONES.map((m) => [m.id, m]));

export function milestoneById(id: string | null | undefined): MilestoneDef | null {
  return (id && BY_ID.get(id)) || null;
}

/** The item a milestone unlocks, or null when it unlocks nothing. */
export function milestoneReward(m: MilestoneDef | null | undefined): CosmeticDef | null {
  return cosmeticById(m?.rewardItemId);
}

/** The milestone that grants an earned item. */
export function milestoneForItem(itemId: string | null | undefined): MilestoneDef | null {
  return MILESTONES.find((m) => m.active && m.rewardItemId === itemId) ?? null;
}

// ── states ───────────────────────────────────────────────────────────────────

/** One row of `user_milestones`, as the app reads it. */
export type MilestoneRow = {
  milestone_id: string;
  progress: number;
  achieved_at: string | null;
  announced_at: string | null;
};

/**
 * locked → in_progress (countable milestones only) → achieved → announced.
 * `achieved` means the server has granted the item and the overlay has not been
 * answered yet; `announced` means it has, and it must never show again.
 */
export type MilestoneState = "locked" | "in_progress" | "achieved" | "announced";

export function milestoneState(m: MilestoneDef, row: MilestoneRow | null | undefined): MilestoneState {
  if (row?.achieved_at) return row.announced_at ? "announced" : "achieved";
  if (m.target > 1 && (row?.progress ?? 0) > 0) return "in_progress";
  return "locked";
}

export type MilestoneView = {
  def: MilestoneDef;
  reward: CosmeticDef | null;
  state: MilestoneState;
  /** True once the item is owned: achieved or announced. */
  done: boolean;
  /** "3 / 10", or null when there is no count to show. */
  progressLabel: string | null;
};

/**
 * Everything the Milestones list shows, grouped and in order. A milestone that grants
 * nothing, or whose feature is switched off, is left out: the list is a list of things
 * to unlock.
 *
 * Progress shows on a countable milestone as soon as there is any, except on the upper
 * rungs of the trip ladder, which stay quiet until the rung below is reached: "2 / 25"
 * next to "2 / 5" is noise.
 */
export function milestoneList(rows: readonly MilestoneRow[]): { group: MilestoneGroup; label: string; items: MilestoneView[] }[] {
  const byId = new Map(rows.map((r) => [r.milestone_id, r]));
  const achieved = (id: string) => !!byId.get(id)?.achieved_at;
  return MILESTONE_GROUPS.map((g) => ({
    group: g.id,
    label: g.label,
    items: MILESTONES
      .filter((m) => m.group === g.id && m.active && m.rewardItemId)
      .map((m) => {
        const row = byId.get(m.id) ?? null;
        const state = milestoneState(m, row);
        const done = state === "achieved" || state === "announced";
        const counts = m.target > 1 && !done && (!m.showProgressAfter || achieved(m.showProgressAfter));
        const n = Math.max(0, Math.min(row?.progress ?? 0, m.target));
        return { def: m, reward: milestoneReward(m), state, done, progressLabel: counts ? `${n} / ${m.target}` : null };
      }),
  })).filter((g) => g.items.length > 0);
}

// ── the unlock overlay's queue ───────────────────────────────────────────────

/** At most this many overlays in one session, however many grants are waiting. */
export const UNLOCK_OVERLAYS_PER_SESSION = 3;

export type PendingUnlock = { milestoneId: string; itemId: string; achievedAt: string };

export type UnlockPlan = {
  /** The overlays to show, in order, one at a time. */
  show: (PendingUnlock & { more: number })[];
  /**
   * Grants that will not get an overlay of their own: marked announced straight away
   * and summed up as "+N more in your closet" on the last overlay shown.
   */
  fold: PendingUnlock[];
};

/**
 * Which pending grants become overlays.
 *
 * Pending means achieved and not yet announced, with an item to show. They are taken in
 * the order they were achieved. A session shows three at most. When more than three are
 * waiting at once (a long-standing account after the backfill), the first three are
 * shown, the rest are folded into a "+N more in your closet" note on the third, and those
 * are announced without an overlay. When three or fewer are waiting but the session has
 * already used some of its three, whatever does not fit simply waits for the next session:
 * nothing earned by doing something is ever swallowed.
 */
export function planUnlocks(pending: readonly PendingUnlock[], shownThisSession: number): UnlockPlan {
  const sorted = [...pending]
    .filter((p) => !!cosmeticById(p.itemId))
    .sort((a, b) => a.achievedAt.localeCompare(b.achievedAt) || a.milestoneId.localeCompare(b.milestoneId));
  const slots = Math.max(0, UNLOCK_OVERLAYS_PER_SESSION - Math.max(0, shownThisSession));
  if (slots === 0 || sorted.length === 0) return { show: [], fold: [] };
  const flood = sorted.length > UNLOCK_OVERLAYS_PER_SESSION;
  const shown = sorted.slice(0, slots);
  const fold = flood ? sorted.slice(slots) : [];
  return {
    show: shown.map((p, i) => ({ ...p, more: i === shown.length - 1 ? fold.length : 0 })),
    fold,
  };
}

/** The note under the third overlay, or null when nothing was folded. */
export function moreInClosetLabel(more: number): string | null {
  return more > 0 ? `+${more} more in your closet` : null;
}

/** What a screen reader says when the overlay opens. */
export function unlockAnnouncement(itemName: string): string {
  return `Congrats! You've unlocked ${itemName}`;
}

/**
 * Which slot "Wear it now" writes. Equipping replaces whatever is in that slot and
 * leaves the other two alone; the hoodie rule is a drawing rule, so a hat unlocked while
 * the hood is up is equipped and simply stays under the hood until the hoodie comes off.
 */
export function wearUnlocked(outfit: Outfit, itemId: string): Outfit {
  const c = cosmeticById(itemId);
  return c ? { ...outfit, [c.slot]: c.id } : outfit;
}
