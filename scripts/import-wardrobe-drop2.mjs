// Wardrobe drop 2: turn the design pack's separated layers into outfit masters.
//
// design/reference/wardrobe-drop2/reference/layers.json holds each new item's layer
// markup, drawn in the same master space as the launch wardrobe (viewBox 0 -8 320 330;
// the bust is that space cropped). This writes one design/zebra/outfits/<id>.svg per item
// in the format scripts/make-outfits.mjs already reads, and adds the 33 rows, the Rainbow
// pack, the seasons and the new earn rules to manifest.json. Re-running it is safe: an
// item already in the manifest is rewritten in place, never duplicated.
//
// What it changes on the way in:
//   - stroke weights: the boards draw at the bust's 5 px outline, the component at 3.5,
//     so every stroke-width is multiplied by 0.7. That is the same factor the launch
//     masters carry (a board 4 is a master 2.8).
//   - where a layer draws: the pack says which part of the zebra a piece belongs to
//     (clipped to the body, behind the body, in front of it but under the head) and that
//     becomes the item's layer, plus a second ".front" group for the two items that have
//     a piece on each side of the outline (the apron's neck loop, the cape's clasp).
//   - ids: the pack's ids for the launch items are descriptive ("yellow_cap"); production
//     ids are not ("cap"), and they are never renamed, so anything that points at a launch
//     item goes through LAUNCH_ID.
//
// Usage: node scripts/import-wardrobe-drop2.mjs && node scripts/make-outfits.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LAUNCH_ID } from "./wardrobe-launch-ids.mjs";

const PACK = "design/reference/wardrobe-drop2";
const OUT = "design/zebra/outfits";
const STROKE = 0.7;
const BODY_PATH = "M124 140 C114 168 110 196 116 222 C122 246 138 258 160 258 L232 258 C258 258 274 240 274 212 C274 186 258 168 236 168 L206 168 C192 168 184 150 186 124 L140 110 Z";

/** Face-and-neck items that sit on the face. Everything else in that slot hangs at the throat. */
const ON_THE_FACE = new Set(["monocle", "snorkel_mask"]);

const catalog = JSON.parse(readFileSync(join(PACK, "wardrobe-catalog.json"), "utf8"));
const milestones = JSON.parse(readFileSync(join(PACK, "milestones.json"), "utf8"));
const layers = JSON.parse(readFileSync(join(PACK, "reference/layers.json"), "utf8"));
const manifest = JSON.parse(readFileSync(join(OUT, "manifest.json"), "utf8"));

const scaleStrokes = (markup) => markup.replace(/stroke-width="([^"]+)"/g, (_, w) => `stroke-width="${Math.round(Number(w) * STROKE * 1000) / 1000}"`);
const svg = (defs, groups) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -8 320 330" width="320" height="330">${defs ? `<defs>${defs}</defs>` : ""}${groups}</svg>`;
const bodyClip = `<clipPath id="body"><path d="${BODY_PATH}"></path></clipPath>`;

const milestoneById = new Map(milestones.milestones.map((m) => [m.id, m]));
// `throat` paints before the head, not after it: a chain, a collar or a camera strap goes
// round the neck and tucks under the muzzle. Painted over the head it cut across the face.
const LAYER_ORDER = { back: 0, torso: 1, trim: 1, skirt: 2, front: 2, throat: 2, hood: 3, face: 5, head: 6 };

const rows = [];
for (const item of catalog.items.filter((i) => i.status === "new")) {
  const art = layers.find((l) => l.id === item.id);
  if (!art) throw new Error(`no layers for ${item.id}`);
  const L = art.layers;
  const slot = item.slot === "face_neck" ? "faceneck" : item.slot;
  let layer, clip = null, extra = [], file = null;

  if (L.art === "bust") {
    layer = slot === "head" ? "head" : ON_THE_FACE.has(item.id) ? "face" : "throat";
    file = svg(L.defs || "", `<g id="${item.id}">${scaleStrokes(L.layer)}</g>`);
  } else if (L.stripe_trim) {
    // drawn by the zebra itself from its own stripes, so there is no master to port
    layer = "trim";
  } else {
    const garment = L.garment_clipped_to_body, back = L.behind_body, front = L.front_before_head;
    const main = garment ? "torso" : back ? "back" : "front";
    layer = main;
    let groups = "";
    if (garment) { clip = "body"; groups += `<g id="${item.id}"><g clip-path="url(#body)">${scaleStrokes(garment)}</g></g>`; }
    else groups += `<g id="${item.id}">${scaleStrokes(back || front)}</g>`;
    if (main !== "front" && front) { extra = ["front"]; groups += `<g id="${item.id}.front">${scaleStrokes(front)}</g>`; }
    if (garment && back) throw new Error(`${item.id}: a clipped garment with a piece behind the body is not handled`);
    file = svg(garment ? bodyClip : "", groups);
  }
  if (file) writeFileSync(join(OUT, `${item.id}.svg`), file);

  const u = item.unlock;
  const status = u.type === "earned" ? "earned" : "paid";
  const m = u.type === "earned" ? milestoneById.get(u.milestone) : null;
  if (u.type === "earned" && !m) throw new Error(`${item.id}: unknown milestone ${u.milestone}`);
  rows.push({
    id: item.id, name: item.name, slot, layer, draw_order: LAYER_ORDER[layer], clip,
    hides_head_slot: false, status,
    price_or_rule: status === "earned" ? `${u.milestone}: ${m.trigger}` : "0.99",
    in_packs: u.type === "pack" ? [u.pack] : [],
    drop: 2,
    ...(extra.length ? { extra_layers: extra } : {}),
    ...(u.type === "seasonal" ? { season: u.season } : {}),
    ...(status === "earned" ? { earn_chip: item.chip.split(" | ")[1] } : {}),
  });
}

// ── manifest: the rows, the packs, the seasons, the earn rules ──
const byId = new Map(manifest.items.map((i) => [i.id, i]));
for (const r of rows) byId.set(r.id, r);
manifest.items = [...byId.values()];

// The two launch earn rules take the milestone engine's ids, so there is one vocabulary.
// The items they grant are unchanged.
const RENAMED = { first_trip: "first_trip_settled", trips_5: "trips_settled_5" };
const EARN_CHIP = { cap: "first trip", party: "5 trips" };
for (const i of manifest.items) {
  if (i.status !== "earned") continue;
  const [rule, ...rest] = String(i.price_or_rule).split(":");
  if (RENAMED[rule]) i.price_or_rule = `${RENAMED[rule]}:${rest.join(":")}`;
  if (EARN_CHIP[i.id]) i.earn_chip = EARN_CHIP[i.id];
}
manifest.earn_rules = Object.fromEntries(
  manifest.items.filter((i) => i.status === "earned").map((i) => [String(i.price_or_rule).split(":")[0], i.id]),
);

// Bachelorette gains the flower crown at the same price; the Rainbow pack is new.
const bach = manifest.packs.bachelorette;
if (!bach.items.includes("flower_crown")) bach.items.push("flower_crown");
manifest.packs.rainbow = { name: catalog.packs.rainbow.name, price: catalog.packs.rainbow.price_usd.toFixed(2), items: ["rainbow_beanie", "rainbow_jersey"] };

// Windows are month-day in US Pacific and are only the shipped default: the live values
// are settings in private.config, read through wardrobe_seasons().
manifest.seasons = {
  summer: { name: "Summer drop", back: "Back next summer", starts: "06-01", ends: "08-31", items: catalog.seasons.summer.items },
  winter: { name: "Winter drop", back: "Back next winter", starts: "12-01", ends: "01-15", items: catalog.seasons.winter.items },
};
manifest.pricing = "Every individual paid item $0.99. Packs: Bachelorette, Jersey and Hat $2.99, Rainbow $1.49. Pack-only items carry no individual price. Serve from config (cosmetics table), never hard-code.";
if (!manifest.rules.some((r) => r.startsWith("gold stripe trim"))) {
  manifest.rules.push(
    "gold stripe trim draws only on a zebra that is Done; before Done it draws nothing",
    "a cape hangs behind the body and the tail; tops still cover the chest only",
    "monocle and snorkel lenses are tinted under 20%",
  );
}
manifest.draw_order = "back items (cape) -> tail -> legs -> body fill/stripes -> torso items (clipped to body or bust neck) -> body outline -> skirt, front items (megaphone, apron loop, cape clasp) and throat items, which tuck under the head -> head+mood -> hood (hoodie only) -> face items -> head items (skipped while hoodie is worn)";

writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`import-wardrobe-drop2: ${rows.length} items, ${rows.filter((r) => r.layer !== "trim").length} masters written, ${manifest.items.length} in the manifest`);
