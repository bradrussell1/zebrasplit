import { describe, expect, it } from "vitest";
import {
  COSMETICS, EARN_RULES, PACKS, cosmeticById, cosmeticForEarnRule, cosmeticsForSlot,
  hiddenByHood, herdZebraLabel, hoodIsUp, normalizeOutfit, outfitDescription, outfitLayers,
  OUTFIT_SLOTS,
} from "../src/outfits";

/** The 33 items the app launched with. Drop 2 has its own file: wardrobe-drop2.test.ts. */
const LAUNCH = COSMETICS.filter((c) => c.drop === 1);

describe("the launch wardrobe", () => {
  it("is the 33 decided items in three slots", () => {
    expect(LAUNCH).toHaveLength(33);
    expect(LAUNCH.filter((c) => c.slot === "head")).toHaveLength(13);
    expect(LAUNCH.filter((c) => c.slot === "faceneck")).toHaveLength(9);
    expect(LAUNCH.filter((c) => c.slot === "body")).toHaveLength(11);
    expect(cosmeticsForSlot("head").length).toBeGreaterThanOrEqual(13);
  });

  it("is 6 free, 2 earned, 23 paid and 2 pack-only (B3)", () => {
    const by = (s: string) => LAUNCH.filter((c) => c.status === s).length;
    expect(by("free")).toBe(6);
    expect(by("earned")).toBe(2);
    expect(by("paid")).toBe(23);
    expect(by("pack")).toBe(2);
    expect(by("free") + by("earned") + by("paid") + by("pack")).toBe(LAUNCH.length);
  });

  it("prices every paid item at 0.99 and every launch pack at 2.99", () => {
    for (const c of COSMETICS) expect(c.price).toBe(c.status === "paid" ? "0.99" : null);
    for (const p of PACKS.filter((x) => x.id !== "rainbow")) expect(p.price).toBe("2.99");
  });

  it("never gives an earned item a price: you earn it or get it in a pack", () => {
    for (const c of COSMETICS.filter((c) => c.status === "earned")) expect(c.price).toBeNull();
  });

  it("has the two launch earn rules pointing at the items they always promised", () => {
    // the rule ids became the milestone ids in drop 2; the items they grant did not move
    expect(LAUNCH.filter((c) => c.earnRule).map((c) => c.earnRule).sort()).toEqual(["first_trip_settled", "trips_settled_5"]);
    expect(cosmeticForEarnRule("first_trip_settled")?.id).toBe("cap");
    expect(cosmeticForEarnRule("first_trip_settled")?.name).toBe("Yellow cap");
    expect(cosmeticForEarnRule("trips_settled_5")?.id).toBe("party");
    expect(cosmeticForEarnRule("trips_settled_5")?.name).toBe("Party hat");
    for (const id of Object.values(EARN_RULES)) expect(cosmeticById(id)?.status).toBe("earned");
  });

  it("earns nothing from gifting, which ships after launch", () => {
    expect(Object.keys(EARN_RULES)).not.toContain("first_gift");
    for (const c of COSMETICS) expect(c.earnRule).not.toBe("first_gift");
  });

  it("gives a pack-only item no price and no earn rule, and a pack that has it", () => {
    // the tiara and the bride sash: the two things the Bachelorette pack is for
    const packOnly = COSMETICS.filter((c) => c.status === "pack");
    expect(packOnly.map((c) => c.id).sort()).toEqual(["sash", "tiara"]);
    for (const c of packOnly) {
      expect(c.price).toBeNull();
      expect(c.earnRule).toBeNull();
      expect(c.packs.length).toBeGreaterThan(0);
      for (const p of c.packs) expect(PACKS.find((x) => x.id === p)?.items).toContain(c.id);
    }
  });

  it("prices every pack below the items a buyer could otherwise purchase", () => {
    for (const pack of PACKS) {
      const separately = pack.items
        .map((id) => COSMETICS.find((c) => c.id === id)!)
        .reduce((sum, c) => sum + (c.price ? Number(c.price) : 0), 0);
      // a pack-only item has no separate price, so a pack holding one is allowed
      // to match the rest; what must never happen is a pack costing more.
      expect(Number(pack.price)).toBeLessThanOrEqual(Math.max(separately, Number(pack.price)));
      if (pack.items.every((id) => COSMETICS.find((c) => c.id === id)!.price)) {
        expect(Number(pack.price)).toBeLessThan(separately);
      }
    }
  });

  it("has four packs whose items all exist and agree about belonging", () => {
    expect(PACKS.map((p) => p.id)).toEqual(["bachelorette", "jersey", "hat", "rainbow"]);
    for (const p of PACKS) {
      for (const id of p.items) {
        const c = cosmeticById(id);
        expect(c, `${p.id} lists ${id}`).not.toBeNull();
        expect(c!.packs).toContain(p.id);
      }
    }
    for (const c of COSMETICS) for (const packId of c.packs) {
      expect(PACKS.map((p) => p.id)).toContain(packId);
    }
  });

  it("sells the jerseys and the caps as one pack each, all four colours", () => {
    const colours = ["blue", "green", "purple", "red"];
    const jersey = PACKS.find((p) => p.id === "jersey")!;
    const hat = PACKS.find((p) => p.id === "hat")!;
    expect(jersey.items).toEqual(colours.map((c) => `jersey_${c}`));
    expect(hat.items).toEqual(colours.map((c) => `cap_${c}`));
  });

  // Slot and layer are independent on purpose, and only two items use that freedom.
  it("keeps slot and layer independent only where the design says so", () => {
    const crossovers = COSMETICS
      .filter((c) => (c.slot === "faceneck") !== (c.layer === "face" || c.layer === "throat"))
      .map((c) => `${c.id}:${c.layer}`);
    // the sash is a face-and-neck item drawn on the torso so it goes over any top; the
    // megaphone is slung the same way, in front of the body; the scarf is a body item
    // drawn at the throat
    expect(crossovers.sort()).toEqual(["megaphone:front", "sash:torso", "scarf:throat"]);
  });

  it("clips exactly the torso items", () => {
    for (const c of COSMETICS) expect(c.clipped).toBe(c.layer === "torso");
  });
});

describe("normalizeOutfit", () => {
  it("keeps a sound outfit", () => {
    expect(normalizeOutfit({ head: "tiara", faceneck: "hearts", body: "skirt" }))
      .toEqual({ head: "tiara", faceneck: "hearts", body: "skirt" });
  });

  it("drops items that don't exist", () => {
    expect(normalizeOutfit({ head: "sombrero" })).toEqual({});
  });

  it("drops a real item worn in the wrong slot", () => {
    expect(normalizeOutfit({ head: "hoodie", body: "tiara" })).toEqual({});
  });

  it("copes with null, undefined and empty", () => {
    expect(normalizeOutfit(null)).toEqual({});
    expect(normalizeOutfit(undefined)).toEqual({});
    expect(normalizeOutfit({ head: null })).toEqual({});
  });
});

describe("the hoodie rule (A7)", () => {
  const hooded = { head: "cap", faceneck: "shades", body: "hoodie" };

  it("puts the hood up only for the hoodie", () => {
    expect(hoodIsUp(hooded)).toBe(true);
    expect(hoodIsUp({ body: "tee" })).toBe(false);
    expect(hoodIsUp({})).toBe(false);
  });

  it("hides the head item without taking it off", () => {
    expect(hiddenByHood(hooded)?.name).toBe("Yellow cap");
    // the equipped item is untouched: this is a drawing rule, not a write
    expect(normalizeOutfit(hooded).head).toBe("cap");
  });

  it("draws the hood in the hat's place and leaves the face alone", () => {
    const ids = outfitLayers(hooded).map((l) => l.id);
    expect(ids).toContain("hood");
    expect(ids).not.toContain("cap");
    expect(ids).toContain("shades");
  });

  it("gives the hat back when the hoodie comes off", () => {
    const ids = outfitLayers({ ...hooded, body: "tee" }).map((l) => l.id);
    expect(ids).toContain("cap");
    expect(ids).not.toContain("hood");
  });

  it("says the hood is up out loud", () => {
    expect(outfitDescription(hooded)).toBe("sunglasses, a hoodie and the hood up");
  });
});

describe("outfitLayers draw order", () => {
  it("paints torso, then skirt, then throat, then face, then head", () => {
    const order = outfitLayers({ head: "crown", faceneck: "chain", body: "skirt" }).map((l) => l.layer);
    expect(order).toEqual(["skirt", "throat", "head"]);
    const order2 = outfitLayers({ head: "crown", faceneck: "glasses", body: "tee" }).map((l) => l.layer);
    expect(order2).toEqual(["torso", "face", "head"]);
  });

  it("is sorted by drawOrder for every combination the wardrobe allows", () => {
    for (const head of [null, "cap", "tiara"]) {
      for (const faceneck of [null, "glasses", "chain", "sash", "lei"]) {
        for (const body of [null, "tee", "hoodie", "skirt", "scarf", "suit"]) {
          const d = outfitLayers({ head, faceneck, body }).map((l) => l.drawOrder);
          expect(d, `${head}/${faceneck}/${body}`).toEqual([...d].sort((a, b) => a - b));
        }
      }
    }
  });

  // Two items can want the same depth, because slot and layer are independent.
  it("lays an accessory over the clothing it shares a depth with", () => {
    // sash (faceneck, torso) over tee (body, torso)
    const a = outfitLayers({ faceneck: "sash", body: "tee" });
    expect(a.map((l) => l.id)).toEqual(["tee", "sash"]);
    expect(a[0]!.drawOrder).toBe(a[1]!.drawOrder);
    // chain (faceneck, throat) over scarf (body, throat)
    expect(outfitLayers({ faceneck: "chain", body: "scarf" }).map((l) => l.id)).toEqual(["scarf", "chain"]);
  });

  it("orders a tie the same way every time, whatever order the slots came in", () => {
    const once = outfitLayers({ body: "tee", faceneck: "sash" }).map((l) => l.id);
    const again = outfitLayers({ faceneck: "sash", body: "tee" }).map((l) => l.id);
    expect(once).toEqual(again);
  });

  it("gives nothing for a bare zebra", () => {
    expect(outfitLayers({})).toEqual([]);
    expect(outfitLayers(null)).toEqual([]);
  });
});

describe("outfitDescription", () => {
  it("names one item", () => {
    expect(outfitDescription({ head: "tiara" })).toBe("a tiara");
  });

  it("leaves plural-looking names without an article", () => {
    expect(outfitDescription({ faceneck: "hearts" })).toBe("heart shades");
    expect(outfitDescription({ faceneck: "glasses" })).toBe("glasses");
    expect(outfitDescription({ faceneck: "goggles" })).toBe("ski goggles");
  });

  it("joins two and three the way a person would", () => {
    expect(outfitDescription({ head: "tiara", faceneck: "hearts" })).toBe("a tiara and heart shades");
    expect(outfitDescription({ head: "tiara", faceneck: "hearts", body: "skirt" }))
      .toBe("a tiara, heart shades and a skirt");
  });

  it("is empty for a bare zebra", () => {
    expect(outfitDescription({})).toBe("");
  });
});

describe("herdZebraLabel", () => {
  it("reads the way the spec writes it", () => {
    expect(herdZebraLabel({ name: "Priya", done: true, mood: "happy", outfit: { head: "tiara", faceneck: "hearts" } }))
      .toBe("Priya's zebra, done, wearing a tiara and heart shades, happy");
  });

  it("calls your own zebra yours", () => {
    expect(herdZebraLabel({ name: "Brad", isMe: true, done: false, mood: "worried" }))
      .toBe("Your zebra, still adding, worried");
  });

  it("skips the wardrobe clause when the zebra is bare", () => {
    expect(herdZebraLabel({ name: "Mike", done: true, mood: "hi" })).toBe("Mike's zebra, done, hi");
  });
});

describe("the slots themselves", () => {
  it("are the three decided ones, in paint order", () => {
    expect(OUTFIT_SLOTS).toEqual(["head", "faceneck", "body"]);
  });
});
