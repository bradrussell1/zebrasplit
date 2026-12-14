/**
 * Wardrobe drop 2: the catalogue, the outfit rules the design pack sets, and the guard
 * that keeps the three copies of the catalogue (the pack, the manifest the app is
 * generated from, and the database seed) saying the same thing.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHIP_SEPARATOR, COSMETICS, PACKS, SEASONS, cosmeticById, outfitLayers, packById, seasonWindowOpen,
  showcaseVariant, wardrobeChip, wearsStripeTrim,
} from "../src/outfits";
// @ts-expect-error plain ESM script without types
import { LAUNCH_ID } from "../../../scripts/wardrobe-launch-ids.mjs";

const ROOT = join(__dirname, "../../..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const pack = JSON.parse(read("design/reference/wardrobe-drop2/wardrobe-catalog.json")) as {
  items: { id: string; name: string; slot: string; art: string; status: string; chip: string; unlock: { type: string; pack?: string; season?: string; milestone?: string } }[];
};
const DROP2 = COSMETICS.filter((c) => c.drop === 2);
const prodId = (packId: string) => (LAUNCH_ID as Record<string, string>)[packId] ?? packId;

describe("wardrobe drop 2: the catalogue", () => {
  it("adds 33 items to the 33 from launch", () => {
    expect(COSMETICS).toHaveLength(66);
    expect(DROP2).toHaveLength(33);
    expect(DROP2.filter((c) => c.slot === "head")).toHaveLength(11);
    expect(DROP2.filter((c) => c.slot === "faceneck")).toHaveLength(13);
    expect(DROP2.filter((c) => c.slot === "body")).toHaveLength(9);
  });

  it("is 15 earned, 11 at $0.99, 3 in packs and 4 seasonal", () => {
    const earned = DROP2.filter((c) => c.status === "earned");
    const seasonal = DROP2.filter((c) => c.season);
    const inPacks = DROP2.filter((c) => c.packs.length > 0);
    const singles = DROP2.filter((c) => c.status === "paid" && !c.season && c.packs.length === 0);
    expect([earned.length, singles.length, inPacks.length, seasonal.length]).toEqual([15, 11, 3, 4]);
  });

  it("matches the design pack item for item: name, slot, how it unlocks", () => {
    const news = pack.items.filter((i) => i.status === "new");
    expect(news.map((i) => i.id).sort()).toEqual(DROP2.map((c) => c.id).sort());
    for (const i of news) {
      const c = cosmeticById(i.id)!;
      expect(c.name).toBe(i.name);
      expect(c.slot).toBe(i.slot === "face_neck" ? "faceneck" : i.slot);
      expect(showcaseVariant(c), `${i.id} art mode`).toBe(i.art);
      if (i.unlock.type === "earned") { expect(c.status).toBe("earned"); expect(c.earnRule).toBe(i.unlock.milestone); }
      else expect(c.status).toBe("paid");
      expect(c.season).toBe(i.unlock.season ?? null);
      expect(c.packs).toEqual(i.unlock.pack ? [i.unlock.pack] : []);
    }
  });

  it("keeps every launch id: nothing anybody owns is renamed or removed", () => {
    const launch = pack.items.filter((i) => i.status === "existing");
    expect(launch).toHaveLength(33);
    for (const i of launch) {
      const c = cosmeticById(prodId(i.id));
      expect(c, `${i.id} -> ${prodId(i.id)}`).not.toBeNull();
      expect(c!.drop).toBe(1);
      expect(c!.name).toBe(i.name);
    }
    expect(Object.keys(LAUNCH_ID)).toHaveLength(33);
  });

  it("never sells an earned item: no price, no pack, no season", () => {
    for (const c of COSMETICS.filter((x) => x.status === "earned")) {
      expect(c.price, c.id).toBeNull();
      expect(c.packs, c.id).toEqual([]);
      expect(c.season, c.id).toBeNull();
      for (const p of PACKS) expect(p.items, `${p.id} holds ${c.id}`).not.toContain(c.id);
    }
  });

  it("leaves the tiara exactly as it is in production: pack-only, in the Bachelorette pack", () => {
    const tiara = cosmeticById("tiara")!;
    expect(tiara.status).toBe("pack");
    expect(tiara.earnRule).toBeNull();
    expect(tiara.packs).toEqual(["bachelorette"]);
  });

  it("adds the flower crown to the Bachelorette pack and a Rainbow pack at $1.49", () => {
    expect(packById("bachelorette")).toMatchObject({ price: "2.99", items: ["sash", "skirt", "tiara", "flower_crown"] });
    expect(packById("rainbow")).toMatchObject({ name: "Rainbow pack", price: "1.49", items: ["rainbow_beanie", "rainbow_jersey"] });
    // every pack item added in drop 2 also sells on its own at $0.99
    for (const id of ["flower_crown", "rainbow_beanie", "rainbow_jersey"]) expect(cosmeticById(id)!.price).toBe("0.99");
    // and the two launch packs that were not meant to change did not
    expect(packById("jersey")!.items).toEqual(["jersey_blue", "jersey_green", "jersey_purple", "jersey_red"]);
    expect(packById("hat")!.items).toEqual(["cap_blue", "cap_green", "cap_purple", "cap_red"]);
  });

  it("puts the four seasonal items in two drops", () => {
    expect(SEASONS.map((s) => [s.id, s.items])).toEqual([
      ["summer", ["hawaiian_shirt", "snorkel_mask"]],
      ["winter", ["holiday_hat", "holiday_sweater"]],
    ]);
    for (const s of SEASONS) for (const id of s.items) expect(cosmeticById(id)!.season).toBe(s.id);
  });
});

describe("wardrobe drop 2: the outfit rules", () => {
  it("still has three slots and one item in each", () => {
    expect(new Set(COSMETICS.map((c) => c.slot))).toEqual(new Set(["head", "faceneck", "body"]));
  });

  it("draws the megaphone in front of the body, over any top, like the bride sash", () => {
    expect(cosmeticById("megaphone")).toMatchObject({ slot: "faceneck", layer: "front" });
    expect(outfitLayers({ faceneck: "megaphone", body: "track_suit" }).map((l) => l.id)).toEqual(["track_suit", "megaphone"]);
    // face and neck still share a slot: a megaphone and a gold chain cannot both be worn
    expect(cosmeticById("chain")!.slot).toBe(cosmeticById("megaphone")!.slot);
  });

  it("hangs the cape behind the body, with only its clasp in front", () => {
    const layers = outfitLayers({ body: "cape" });
    expect(layers.map((l) => [l.id, l.layer, l.drawOrder])).toEqual([["cape", "back", 0], ["cape.front", "front", 2]]);
    expect(layers.every((l) => !l.clipped)).toBe(true);
  });

  it("clips every new top to the chest so the barrel stripes stay visible", () => {
    for (const id of ["track_suit", "rainbow_jersey", "hawaiian_shirt", "puffer_vest", "life_vest", "holiday_sweater", "apron"]) {
      expect(cosmeticById(id), id).toMatchObject({ slot: "body", layer: "torso", clipped: true });
    }
    expect(outfitLayers({ body: "apron" }).map((l) => l.id)).toEqual(["apron", "apron.front"]);
  });

  it("gives the gold stripe trim no art of its own: the zebra draws it, and only when Done", () => {
    expect(cosmeticById("gold_stripe_trim")).toMatchObject({ slot: "body", layer: "trim", clipped: false });
    expect(wearsStripeTrim({ body: "gold_stripe_trim" })).toBe(true);
    expect(wearsStripeTrim({ body: "tee" })).toBe(false);
    const mobile = read("apps/mobile/src/ui/zebra/outfits.generated.tsx");
    const site = read("apps/site/components/zebra/outfits.generated.ts");
    expect(mobile).not.toContain('"gold_stripe_trim"');
    expect(site).not.toContain('"gold_stripe_trim"');
  });

  it("keeps the hoodie rule: the hood still hides a drop 2 hat without taking it off", () => {
    const layers = outfitLayers({ head: "halo", body: "hoodie" }).map((l) => l.id);
    expect(layers).toContain("hood");
    expect(layers).not.toContain("halo");
  });

  it("paints in order for every drop 2 item against every other slot", () => {
    for (const head of [null, ...DROP2.filter((c) => c.slot === "head").map((c) => c.id)]) {
      for (const faceneck of [null, "megaphone", "monocle", "medal", "sash"]) {
        for (const body of [null, "cape", "apron", "gold_stripe_trim", "track_suit", "hoodie", "skirt"]) {
          const d = outfitLayers({ head, faceneck, body }).map((l) => l.drawOrder);
          expect(d, `${head}/${faceneck}/${body}`).toEqual([...d].sort((a, b) => a - b));
        }
      }
    }
  });

  it("has art for every layer the catalogue asks for, in both renderers", () => {
    const mobile = read("apps/mobile/src/ui/zebra/outfits.generated.tsx");
    const site = read("apps/site/components/zebra/outfits.generated.ts");
    for (const c of DROP2) {
      for (const spec of outfitLayers({ [c.slot]: c.id })) {
        if (spec.layer === "trim") continue;
        expect(mobile, `mobile ${spec.id}`).toContain(`  ${JSON.stringify(spec.id)}: (`);
        expect(site, `site ${spec.id}`).toContain(`  ${JSON.stringify(spec.id)}: (`);
      }
    }
  });
});

describe("wardrobe drop 2: the art", () => {
  const PALETTE = new Set(["#1D1A17", "#FFFBF2", "#E2FF2B", "#FF4FA3", "#FFE4F1", "#FFFFFF", "#3A3631", "#5C5852", "#2F6BFF", "#1FA463", "#7A4DFF", "#F0443A"]);
  const master = (id: string) => read(`design/zebra/outfits/${id}.svg`);
  const drawn = DROP2.filter((c) => c.layer !== "trim");

  it("uses only the palette: ink, cream, volt, pink, blush and the four team colours", () => {
    for (const c of drawn) {
      for (const hex of master(c.id).match(/#[0-9A-Fa-f]{6}\b/g) ?? []) expect(PALETTE.has(hex.toUpperCase()), `${c.id} uses ${hex}`).toBe(true);
    }
  });

  it("keeps the rainbow items to the team colours plus volt and pink", () => {
    const ok = new Set(["#2F6BFF", "#1FA463", "#7A4DFF", "#F0443A", "#E2FF2B", "#FF4FA3", "#1D1A17", "#FFFBF2"]);
    for (const id of ["rainbow_beanie", "rainbow_jersey"]) {
      for (const hex of master(id).match(/#[0-9A-Fa-f]{6}\b/g) ?? []) expect(ok.has(hex.toUpperCase()), `${id} uses ${hex}`).toBe(true);
    }
  });

  it("keeps every lens see-through: under 20% on the monocle and the snorkel mask, 55% at most anywhere", () => {
    for (const c of drawn) {
      for (const m of master(c.id).matchAll(/fill-opacity="([^"]+)"/g)) expect(Number(m[1]), `${c.id} tint`).toBeLessThanOrEqual(0.55);
    }
    for (const id of ["monocle", "snorkel_mask"]) {
      const tints = [...master(id).matchAll(/fill-opacity="([^"]+)"/g)].map((m) => Number(m[1]));
      expect(tints.length, `${id} has a tinted lens`).toBeGreaterThan(0);
      for (const t of tints) expect(t, `${id} lens`).toBeLessThan(0.2);
    }
  });

  it("draws no words, so no item can carry a logo, a team name or a brand", () => {
    // the only text in the wardrobe is a jersey number, as on the launch jerseys
    for (const c of drawn) {
      for (const m of master(c.id).matchAll(/<text[^>]*>([^<]*)<\/text>/g)) expect(m[1], c.id).toMatch(/^\d{1,2}$/);
    }
    expect(master("rainbow_jersey")).toMatch(/<text[^>]*>7<\/text>/);
  });

  it("carries the component's stroke weights, not the board's", () => {
    // the boards draw the bust outline at 5; the component draws it at 3.5
    const board = JSON.parse(read("design/reference/wardrobe-drop2/reference/layers.json")) as { id: string; layers: Record<string, unknown> }[];
    for (const c of drawn) {
      const src = Object.values(board.find((b) => b.id === c.id)!.layers).filter((v): v is string => typeof v === "string").join("");
      const want = [...src.matchAll(/stroke-width="([^"]+)"/g)].map((m) => Math.round(Number(m[1]) * 0.7 * 1000) / 1000).sort();
      const got = [...master(c.id).matchAll(/stroke-width="([^"]+)"/g)].map((m) => Number(m[1])).sort();
      expect(got, c.id).toEqual(want);
    }
  });
});

describe("wardrobe chips", () => {
  it('joins with " | " and never with a middle dot, launch items included', () => {
    expect(CHIP_SEPARATOR).toBe(" | ");
    for (const c of COSMETICS) {
      for (const live of [true, false]) expect(wardrobeChip(c, { seasonLive: live }).label, c.id).not.toContain("·");
    }
    expect(wardrobeChip(cosmeticById("cap")!).label).toBe("Earned | first trip");
    expect(wardrobeChip(cosmeticById("party")!).label).toBe("Earned | 5 trips");
    expect(wardrobeChip(cosmeticById("receipt_scarf")!).label).toBe("Earned | 1st scan");
  });

  it("says what the design pack says on every drop 2 item", () => {
    for (const i of pack.items.filter((x) => x.status === "new")) {
      expect(wardrobeChip(cosmeticById(i.id)!, { seasonLive: true }).label, i.id).toBe(i.chip);
    }
  });

  it("has one kind per way of getting an item", () => {
    const kind = (id: string) => wardrobeChip(cosmeticById(id)!, { seasonLive: true }).kind;
    expect(kind("beanie")).toBe("free");
    expect(kind("halo")).toBe("earned");
    expect(kind("chef_hat")).toBe("price");
    expect(kind("rainbow_beanie")).toBe("pack");
    expect(kind("holiday_hat")).toBe("seasonal");
  });

  it("names the pack a launch item is really in: caps are the Hat pack in production", () => {
    expect(wardrobeChip(cosmeticById("cap_blue")!).label).toBe("Hat pack");
    expect(wardrobeChip(cosmeticById("jersey_blue")!).label).toBe("Jersey pack");
    expect(wardrobeChip(cosmeticById("tiara")!).label).toBe("Bachelorette pack");
  });

  it("shows the store's own price string when it has one", () => {
    expect(wardrobeChip(cosmeticById("beret")!).label).toBe("$0.99");
    expect(wardrobeChip(cosmeticById("beret")!, { price: "¥160" }).label).toBe("¥160");
  });

  it('says "Back next summer" outside the window', () => {
    expect(wardrobeChip(cosmeticById("snorkel_mask")!, { seasonLive: false }).label).toBe("Back next summer");
    expect(wardrobeChip(cosmeticById("holiday_sweater")!, { seasonLive: false }).label).toBe("Back next winter");
    expect(wardrobeChip(cosmeticById("holiday_sweater")!, { seasonLive: true }).label).toBe("Winter drop");
  });
});

describe("season windows", () => {
  it("opens a plain window on its first and last day", () => {
    expect(seasonWindowOpen("06-01", "08-31", "05-31")).toBe(false);
    expect(seasonWindowOpen("06-01", "08-31", "06-01")).toBe(true);
    expect(seasonWindowOpen("06-01", "08-31", "08-31")).toBe(true);
    expect(seasonWindowOpen("06-01", "08-31", "09-01")).toBe(false);
  });

  it("wraps the new year for the winter drop", () => {
    expect(seasonWindowOpen("12-01", "01-15", "11-30")).toBe(false);
    expect(seasonWindowOpen("12-01", "01-15", "12-14")).toBe(true);
    expect(seasonWindowOpen("12-01", "01-15", "01-15")).toBe(true);
    expect(seasonWindowOpen("12-01", "01-15", "01-16")).toBe(false);
  });
});

describe("the database seed says what the manifest says", () => {
  const sql = read("supabase/migrations/20261214000001_wardrobe_drop2_catalog.sql");
  const rows = [...sql.matchAll(/^\s*\('([a-z_]+)', '(head|faceneck|body)', '([^']+)', '([a-z]+)', (\d), (true|false), (true|false), '(earned|paid)', (null|0\.99), (null|'[a-z_0-9]+'), (null|'[a-z_.]+'), (null|'[a-z]+'), 2\)/gm)];

  it("seeds exactly the 33 drop 2 items", () => {
    expect(rows.map((r) => r[1]).sort()).toEqual(DROP2.map((c) => c.id).sort());
  });

  it("agrees on slot, layer, order, clip, status, price, rule, product and season", () => {
    const unq = (s: string) => (s === "null" ? null : s.replace(/'/g, ""));
    for (const r of rows) {
      const c = cosmeticById(r[1]!)!;
      // neck items were seeded at depth 4, over the head; 20261214000003 moved them under it
      const seededOrder = c.layer === "throat" ? 4 : c.drawOrder;
      expect([r[2], r[3], r[4], Number(r[5]), r[6] === "true", r[7] === "true", r[8]], c.id)
        .toEqual([c.slot, c.name, c.layer, seededOrder, c.clipped, c.hidesHeadSlot, c.status]);
      expect(unq(r[9]!), `${c.id} price`).toBe(c.price);
      expect(unq(r[10]!), `${c.id} rule`).toBe(c.earnRule);
      expect(unq(r[11]!), `${c.id} product`).toBe(c.status === "paid" ? `com.zebrasplit.cosmetic.${c.id}` : null);
      expect(unq(r[12]!), `${c.id} season`).toBe(c.season);
    }
  });

  it("moves every neck item to the depth the app paints it at", () => {
    const fix = read("supabase/migrations/20261214000003_throat_under_head.sql");
    const throat = COSMETICS.filter((c) => c.layer === "throat");
    expect(throat).toHaveLength(13);
    expect(new Set(throat.map((c) => c.drawOrder))).toEqual(new Set([2]));
    expect(fix).toMatch(/update public\.cosmetics set draw_order = 2 where layer = 'throat'/);
  });

  it("seeds the Rainbow pack and adds the flower crown to Bachelorette", () => {
    expect(sql).toContain("('rainbow', 'Rainbow pack', 1.49, null, array['rainbow_beanie', 'rainbow_jersey'], 'com.zebrasplit.pack.rainbow')");
    expect(sql).toMatch(/array_append\(item_ids, 'flower_crown'\)\s+where id = 'bachelorette'/);
  });

  it("never updates or deletes a launch item's id, price or ownership", () => {
    expect(sql).not.toMatch(/delete\s+from\s+public\.(cosmetics|user_cosmetics|cosmetic_packs)/i);
    expect(sql).not.toMatch(/update\s+public\.cosmetics\s+set\s+(id|price_usd|status)/i);
  });
});
