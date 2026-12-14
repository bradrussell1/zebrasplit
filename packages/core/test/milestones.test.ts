/**
 * Milestones, the part the app owns: what the 19 are, how the list reads, and which
 * pending grants become unlock overlays. Whether one is achieved is the database's
 * decision and is tested there (supabase/tests/milestones.sql); the last two blocks
 * here hold the migration to the same definitions without needing a database.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MILESTONES, MILESTONE_GROUPS, UNLOCK_OVERLAYS_PER_SESSION, milestoneById, milestoneForItem, milestoneList,
  milestoneReward, milestoneState, moreInClosetLabel, planUnlocks, unlockAnnouncement, wearUnlocked,
  type MilestoneRow, type PendingUnlock,
} from "../src/milestones";
import { COSMETICS, cosmeticById, hoodIsUp, outfitLayers } from "../src/outfits";
// @ts-expect-error plain ESM script without types
import { LAUNCH_ID } from "../../../scripts/wardrobe-launch-ids.mjs";

const ROOT = join(__dirname, "../../..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const pack = JSON.parse(read("design/reference/wardrobe-drop2/milestones.json")) as {
  milestones: { id: string; group: string; reward_item: string | null; target: number; status: string }[];
};
const prodId = (id: string | null) => (id === null ? null : (LAUNCH_ID as Record<string, string>)[id] ?? id);
const row = (id: string, progress: number, achieved = false, announced = false): MilestoneRow => ({
  milestone_id: id, progress, achieved_at: achieved ? "2026-12-14T10:00:00Z" : null, announced_at: announced ? "2026-12-14T10:01:00Z" : null,
});

describe("the 19 milestones", () => {
  it("are the pack's 19: 4 from launch and 15 new", () => {
    expect(MILESTONES).toHaveLength(19);
    expect(MILESTONES.map((m) => m.id).sort()).toEqual(pack.milestones.map((m) => m.id).sort());
    expect(pack.milestones.filter((m) => m.status === "existing")).toHaveLength(4);
  });

  it("agree with the pack on group and target", () => {
    for (const p of pack.milestones) {
      const m = milestoneById(p.id)!;
      expect(m.group, p.id).toBe(p.group);
      expect(m.target, p.id).toBe(p.target);
    }
  });

  it("unlock the item the pack says, by its production id", () => {
    for (const p of pack.milestones) {
      expect(milestoneById(p.id)!.rewardItemId, p.id).toBe(prodId(p.reward_item));
    }
  });

  it("keep the launch rewards: first trip is the yellow cap, five trips the party hat, first expense nothing", () => {
    expect(milestoneReward(milestoneById("first_trip_settled"))?.name).toBe("Yellow cap");
    expect(milestoneReward(milestoneById("trips_settled_5"))?.name).toBe("Party hat");
    expect(milestoneById("first_expense")!.rewardItemId).toBeNull();
  });

  it("keep the tiara both ways: in the pack today, and for a first gift once gifting exists", () => {
    // decided 2026-12-14. Until gifting exists the milestone is off, so today the tiara is
    // exactly what it is in production: the Bachelorette pack's item, with no lock on it.
    expect(milestoneById("first_gift_sent")).toMatchObject({ active: false, rewardItemId: "tiara" });
    expect(milestoneForItem("tiara")).toBeNull();
    expect(cosmeticById("tiara")).toMatchObject({ status: "pack", earnRule: null, packs: ["bachelorette"] });
    expect(milestoneList([]).flatMap((g) => g.items).map((i) => i.def.id)).not.toContain("first_gift_sent");
  });

  it("put exactly one milestone behind every earned item, and the two point at each other", () => {
    const earned = COSMETICS.filter((c) => c.status === "earned");
    expect(earned).toHaveLength(17);
    for (const c of earned) {
      const m = milestoneForItem(c.id);
      expect(m, c.id).not.toBeNull();
      expect(m!.id).toBe(c.earnRule);
    }
    const rewards = MILESTONES.filter((m) => m.active && m.rewardItemId).map((m) => m.rewardItemId);
    expect(new Set(rewards).size).toBe(rewards.length);
    for (const id of rewards) expect(cosmeticById(id)!.status, id!).toBe("earned");
  });

  it("depend on nothing about money: no label mentions an amount", () => {
    for (const m of MILESTONES) expect(m.label, m.id).not.toMatch(/\$|spend|spent|dollar/i);
  });

  it("are grouped First trip, The herd, Mastery, Settling, Loyalty", () => {
    expect(MILESTONE_GROUPS.map((g) => g.label)).toEqual(["First trip", "The herd", "Mastery", "Settling", "Loyalty"]);
  });
});

describe("milestone states", () => {
  const single = milestoneById("first_done")!;
  const counted = milestoneById("itemized_splits_10")!;

  it("starts locked", () => {
    expect(milestoneState(single, null)).toBe("locked");
    expect(milestoneState(counted, row(counted.id, 0))).toBe("locked");
  });

  it("is in progress only for a countable milestone", () => {
    expect(milestoneState(counted, row(counted.id, 4))).toBe("in_progress");
    // a single-step milestone goes straight from locked to achieved
    expect(milestoneState(single, row(single.id, 0))).toBe("locked");
  });

  it("is achieved until the overlay is answered, then announced", () => {
    expect(milestoneState(single, row(single.id, 1, true))).toBe("achieved");
    expect(milestoneState(single, row(single.id, 1, true, true))).toBe("announced");
  });
});

describe("the Milestones list", () => {
  it("lists the 17 that unlock something, in the five groups", () => {
    const list = milestoneList([]);
    expect(list.map((g) => g.label)).toEqual(["First trip", "The herd", "Mastery", "Settling", "Loyalty"]);
    expect(list.map((g) => g.items.length)).toEqual([3, 3, 4, 3, 4]);
    expect(list.flatMap((g) => g.items).every((i) => i.reward !== null)).toBe(true);
  });

  it("shows n / target on a countable milestone and nothing on a single step", () => {
    const list = milestoneList([row("itemized_splits_10", 4), row("friends_joined_3", 2)]).flatMap((g) => g.items);
    expect(list.find((i) => i.def.id === "itemized_splits_10")!.progressLabel).toBe("4 / 10");
    expect(list.find((i) => i.def.id === "friends_joined_3")!.progressLabel).toBe("2 / 3");
    expect(list.find((i) => i.def.id === "first_done")!.progressLabel).toBeNull();
  });

  it("shows 0 / target before anything has happened", () => {
    const item = milestoneList([]).flatMap((g) => g.items).find((i) => i.def.id === "trips_settled_5")!;
    expect(item.progressLabel).toBe("0 / 5");
  });

  it("keeps the upper rungs of the trip ladder quiet until the rung below is reached", () => {
    const at2 = milestoneList([row("first_trip_settled", 1, true, true), row("trips_settled_5", 2), row("trips_settled_10", 2), row("trips_settled_25", 2)]).flatMap((g) => g.items);
    expect(at2.find((i) => i.def.id === "trips_settled_5")!.progressLabel).toBe("2 / 5");
    expect(at2.find((i) => i.def.id === "trips_settled_10")!.progressLabel).toBeNull();
    expect(at2.find((i) => i.def.id === "trips_settled_25")!.progressLabel).toBeNull();

    const at6 = milestoneList([row("trips_settled_5", 5, true, true), row("trips_settled_10", 6), row("trips_settled_25", 6)]).flatMap((g) => g.items);
    expect(at6.find((i) => i.def.id === "trips_settled_10")!.progressLabel).toBe("6 / 10");
    expect(at6.find((i) => i.def.id === "trips_settled_25")!.progressLabel).toBeNull();
  });

  it("drops the count and marks it done once achieved", () => {
    const item = milestoneList([row("friends_joined_3", 3, true)]).flatMap((g) => g.items).find((i) => i.def.id === "friends_joined_3")!;
    expect(item.done).toBe(true);
    expect(item.progressLabel).toBeNull();
  });

  it("never shows more than the target", () => {
    const item = milestoneList([row("itemized_splits_10", 14)]).flatMap((g) => g.items).find((i) => i.def.id === "itemized_splits_10")!;
    expect(item.progressLabel).toBe("10 / 10");
  });
});

describe("the unlock overlay's queue", () => {
  const p = (milestoneId: string, minute: number): PendingUnlock => ({
    milestoneId, itemId: milestoneById(milestoneId)!.rewardItemId!, achievedAt: `2026-12-14T10:${String(minute).padStart(2, "0")}:00Z`,
  });

  it("shows nothing when nothing is pending", () => {
    expect(planUnlocks([], 0)).toEqual({ show: [], fold: [] });
  });

  it("shows one at a time in the order they were achieved", () => {
    const plan = planUnlocks([p("first_done", 9), p("first_dazzle", 3), p("first_receipt_scan", 5)], 0);
    expect(plan.show.map((s) => s.milestoneId)).toEqual(["first_dazzle", "first_receipt_scan", "first_done"]);
    expect(plan.show.every((s) => s.more === 0)).toBe(true);
    expect(plan.fold).toEqual([]);
  });

  it("shows three at most in a session", () => {
    expect(UNLOCK_OVERLAYS_PER_SESSION).toBe(3);
    expect(planUnlocks([p("first_done", 1)], 3).show).toEqual([]);
    expect(planUnlocks([p("first_done", 1), p("first_dazzle", 2)], 2).show.map((s) => s.milestoneId)).toEqual(["first_done"]);
  });

  it("leaves what does not fit pending, so something earned by doing is never swallowed", () => {
    const plan = planUnlocks([p("first_done", 1), p("first_dazzle", 2)], 2);
    expect(plan.fold).toEqual([]);   // first_dazzle waits for the next session
  });

  it("folds a backfill flood: three overlays, the rest announced, a +N note on the third", () => {
    const flood = [p("first_dazzle", 1), p("first_done", 2), p("first_receipt_scan", 3), p("first_trip_settled", 4), p("first_quick_pay", 5), p("first_nights_split", 6)];
    const plan = planUnlocks(flood, 0);
    expect(plan.show.map((s) => s.milestoneId)).toEqual(["first_dazzle", "first_done", "first_receipt_scan"]);
    expect(plan.show.map((s) => s.more)).toEqual([0, 0, 3]);
    expect(plan.fold.map((s) => s.milestoneId)).toEqual(["first_trip_settled", "first_quick_pay", "first_nights_split"]);
    expect(moreInClosetLabel(plan.show[2]!.more)).toBe("+3 more in your closet");
  });

  it("does not fold exactly three", () => {
    const plan = planUnlocks([p("first_dazzle", 1), p("first_done", 2), p("first_receipt_scan", 3)], 0);
    expect(plan.show).toHaveLength(3);
    expect(plan.fold).toEqual([]);
    expect(moreInClosetLabel(plan.show[2]!.more)).toBeNull();
  });

  it("ignores a grant whose item this build does not know", () => {
    expect(planUnlocks([{ milestoneId: "from_the_future", itemId: "jetpack", achievedAt: "2026-12-14T10:00:00Z" }], 0).show).toEqual([]);
  });

  it("breaks a tie in achieved_at the same way every time", () => {
    const a = planUnlocks([p("first_done", 1), p("first_dazzle", 1)], 0).show.map((s) => s.milestoneId);
    const b = planUnlocks([p("first_dazzle", 1), p("first_done", 1)], 0).show.map((s) => s.milestoneId);
    expect(a).toEqual(b);
  });
});

describe("Wear it now", () => {
  it("replaces whatever was in the item's slot and leaves the other two", () => {
    expect(wearUnlocked({ head: "crown", faceneck: "chain", body: "tee" }, "halo")).toEqual({ head: "halo", faceneck: "chain", body: "tee" });
    expect(wearUnlocked({ head: "crown", faceneck: "chain", body: "tee" }, "megaphone")).toEqual({ head: "crown", faceneck: "megaphone", body: "tee" });
  });

  it("still obeys the hoodie rule: a hat unlocked under a hood is equipped but hidden", () => {
    const worn = wearUnlocked({ body: "hoodie" }, "halo");
    expect(worn.head).toBe("halo");
    expect(hoodIsUp(worn)).toBe(true);
    expect(outfitLayers(worn).map((l) => l.id)).not.toContain("halo");
  });

  it("does nothing for an item that does not exist", () => {
    expect(wearUnlocked({ head: "crown" }, "jetpack")).toEqual({ head: "crown" });
  });

  it("is read out as the overlay says it", () => {
    expect(unlockAnnouncement("Receipt scarf")).toBe("Congrats! You've unlocked Receipt scarf");
  });
});

// ── the migration, read as text ──────────────────────────────────────────────

describe("the milestones migration seeds what this file defines", () => {
  const sql = read("supabase/migrations/20261214000002_milestones.sql");
  const seeded = [...sql.matchAll(/^\s*\('([a-z_0-9]+)',\s+'(first_trip|herd|mastery|settling|loyalty)',\s+(null|'[a-z_]+'),\s+(\d+),\s+(true|false),\s+(\d+)\)/gm)]
    .map((m) => ({ id: m[1]!, group: m[2]!, reward: m[3] === "null" ? null : m[3]!.replace(/'/g, ""), target: Number(m[4]), active: m[5] === "true", sort: Number(m[6]) }));

  it("seeds all 19, with the same group, reward, target and switch", () => {
    expect(seeded.map((s) => s.id).sort()).toEqual(MILESTONES.map((m) => m.id).sort());
    for (const s of seeded) {
      const m = milestoneById(s.id)!;
      expect([s.group, s.reward, s.target, s.active], s.id).toEqual([m.group, m.rewardItemId, m.target, m.active]);
    }
  });

  it("sorts them in the order the list shows them", () => {
    const bySort = [...seeded].sort((a, b) => a.sort - b.sort).map((s) => s.id);
    expect(bySort).toEqual(MILESTONES.map((m) => m.id));
  });

  it("computes progress for every active milestone, and for none that is not", () => {
    const body = sql.slice(sql.indexOf("create or replace function private.milestone_progress"), sql.indexOf("-- 6. Evaluate, and grant"));
    for (const m of MILESTONES.filter((x) => x.active)) expect(body, m.id).toContain(`'${m.id}'`);
    expect(body).not.toContain("first_gift_sent");
  });

  it("never reads an amount to decide a milestone, beyond the empty-trip guard", () => {
    const body = sql.slice(sql.indexOf("create or replace function private.trip_qualifies"), sql.indexOf("-- 6. Evaluate, and grant"));
    const amounts = body.match(/\b\w*(amount|share)_cents\b/g) ?? [];
    expect(amounts).toEqual(["base_amount_cents"]);
    expect(body).toMatch(/e\.base_amount_cents > 0/);
  });

  it("gives clients no way to write progress or grants", () => {
    expect(sql).not.toMatch(/create policy \w+ on public\.user_milestones for (insert|update|delete|all)/);
    expect(sql).toMatch(/revoke insert, update, delete on public\.milestones, public\.user_milestones from authenticated/);
    // the engine lives in the private schema, which the API does not expose
    for (const fn of ["evaluate_milestones", "milestone_progress", "trip_qualifies"]) expect(sql).not.toMatch(new RegExp(`function public\\.${fn}`));
  });

  it("wraps every trigger's evaluation so a milestone can never fail a save or a payment", () => {
    const triggers = ["ms_on_expense", "ms_on_member_joined", "ms_on_member_done", "ms_on_settlement_created", "ms_on_settlement_status", "ms_on_trip_settled"];
    for (const t of triggers) {
      const start = sql.indexOf(`create or replace function private.${t}()`);
      const body = sql.slice(start, sql.indexOf("end $$;", start));
      expect(body, t).toMatch(/exception when others then\s+raise warning/);
    }
  });
});

describe("save_expense and log_event are the shipped functions plus the stated additions", () => {
  const grab = (file: string, start: string) => {
    const s = read(file);
    const i = s.lastIndexOf(start);
    return s.slice(i, s.indexOf("\nend $$;", i));
  };
  const lines = (s: string) => s.split("\n").map((l) => l.trimEnd());

  it("save_expense differs from 20261001000002 only by the two offline columns", () => {
    const before = lines(grab("supabase/migrations/20261001000002_qa_fixes.sql", "create or replace function public.save_expense(p jsonb)"));
    const after = lines(grab("supabase/migrations/20261214000002_milestones.sql", "create or replace function public.save_expense(p jsonb)"));
    const added = after.filter((l) => !before.includes(l));
    const removed = before.filter((l) => !after.includes(l));
    expect(removed).toHaveLength(2);   // the column list and the last line of values
    expect(added).toHaveLength(4);
    expect(added.join("\n")).toContain("created_by, created_offline, client_created_at)");
    expect(added.join("\n")).toContain("private.client_time(p->>'client_created_at')");
    for (const l of removed) expect(l).toMatch(/receipt_url/);
  });

  it("log_event differs from 20261019000001 only by the three overlay events", () => {
    const before = lines(grab("supabase/migrations/20261019000001_admin_feedback_funnel.sql", "create or replace function public.log_event(\n"));
    const after = lines(grab("supabase/migrations/20261214000002_milestones.sql", "create or replace function public.log_event(\n"));
    const added = after.filter((l) => !before.includes(l));
    expect(before.filter((l) => !after.includes(l))).toHaveLength(1);
    expect(added).toHaveLength(2);
    expect(added.join("\n")).toContain("'unlock_overlay_shown', 'unlock_overlay_wear', 'unlock_overlay_dismiss'");
    // the grant event is the server's to write, never a client's
    expect(after.join("\n")).not.toMatch(/'milestone_achieved'/);
  });
});
