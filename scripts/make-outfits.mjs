// Port design/zebra/outfits/*.svg into one generated React Native component map.
//
// The masters are machine-drawn, all in the full-zebra space (viewBox 0 -8 320 330), and
// use a small, fixed vocabulary: g, path, rect, circle, ellipse, text, defs, clipPath.
// Hand-porting 32 of them would be 32 chances to mistype a path; this reads them instead,
// so re-running it after a redraw is the whole update.
//
// Three things it does beyond a literal translation:
//   - every colour becomes a theme token, so the generated file holds no hex literal
//   - every stroke-width is multiplied by `k`, the caller's stroke scale (the outline has
//     to thicken as a zebra shrinks into a herd, DESIGN_SYSTEM §7)
//   - `url(#body)`, which 10 torso items clip themselves to, becomes the `clip` prop, so
//     the Zebra can clip to the body path on the full form and the neck path on the bust
//
// react-native-svg has no `paint-order`, so a text node that asked for stroke-behind-fill
// is emitted twice: once stroked, once filled.
//
// The marketing site gets the same art a third way: plain data (tag, attributes, children)
// that its DOM-SVG Zebra renders with createElement, in the same file shape as its geometry.
//
// Usage: node scripts/make-outfits.mjs
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SRC = "design/zebra/outfits";
const OUT = "apps/mobile/src/ui/zebra/outfits.generated.tsx";
const WEB = "apps/site/components/zebra/outfits.generated.ts";
const CAT = "packages/core/src/outfits.generated.ts";

const COLOR = {
  "#1D1A17": "c.ink", "#FFFBF2": "c.hide", "#E2FF2B": "c.volt", "#FF4FA3": "c.pink",
  "#FFE4F1": "c.blush", "#3A3631": "c.shade", "#5C5852": "c.shadeSoft", "#FFFFFF": "c.white",
  "#2F6BFF": "c.team.blue", "#1FA463": "c.team.green", "#7A4DFF": "c.team.purple", "#F0443A": "c.team.red",
};
const TAG = { g: "G", path: "Path", rect: "Rect", circle: "Circle", ellipse: "Ellipse", text: "SvgText", clipPath: "ClipPath", defs: "Defs" };
const PROP = {
  "stroke-width": "strokeWidth", "stroke-linejoin": "strokeLinejoin", "stroke-linecap": "strokeLinecap",
  "stroke-opacity": "strokeOpacity", "stroke-dasharray": "strokeDasharray", "fill-opacity": "fillOpacity",
  "clip-path": "clipPath", "font-size": "fontSize", "font-weight": "fontWeight", "font-family": "fontFamily",
  "text-anchor": "textAnchor",
};
const NUMERIC = new Set(["x", "y", "width", "height", "rx", "ry", "cx", "cy", "r", "fontSize", "strokeOpacity", "fillOpacity"]);

/** Minimal tokenizer: these files are generated, so there is no CDATA, comment or entity. */
function parse(svg) {
  const body = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  const nodes = [];
  const stack = [{ children: nodes }];
  const re = /<(\/?)([a-zA-Z]+)((?:\s+[a-zA-Z-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(body))) {
    const [, close, tag, attrText, selfClose, text] = m;
    const top = stack[stack.length - 1];
    if (text !== undefined) {
      const t = text.trim();
      if (t) top.children.push({ text: t });
      continue;
    }
    if (close) { stack.pop(); continue; }
    const attrs = {};
    for (const a of attrText.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    const node = { tag, attrs, children: [] };
    top.children.push(node);
    if (!selfClose) stack.push(node);
  }
  return nodes;
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? (Math.round(n * 1000) / 1000) : null; };

/** The item being emitted's own clip paths: master id -> the namespaced id it is drawn with. */
let localClips = new Map();

function emitAttrs(tag, attrs) {
  const out = [];
  let paintOrder = false;
  for (const [rawKey, rawVal] of Object.entries(attrs)) {
    if (rawKey === "id") {
      // ids are per-item and unused once inlined, except on an item's own clip path
      if (tag === "clipPath" && localClips.has(rawVal)) out.push(`id="${localClips.get(rawVal)}"`);
      continue;
    }
    if (rawKey === "paint-order") { paintOrder = true; continue; }
    const key = PROP[rawKey] ?? rawKey;
    let val = rawVal;
    if (key === "clipPath") {
      if (val === "url(#body)") { out.push("clipPath={clip}"); continue; }
      // an item's own clip (the rainbow beanie's dome): namespaced so two items can't collide
      const own = val.match(/^url\(#([\w-]+)\)$/);
      if (!own || !localClips.has(own[1])) throw new Error(`unexpected clip ${val}`);
      out.push(`clipPath="url(#${localClips.get(own[1])})"`);
      continue;
    }
    if (key === "fontFamily") { out.push("fontFamily={black}"); continue; }
    if (key === "strokeWidth") { out.push(`strokeWidth={${num(val)} * k}`); continue; }
    if (key === "fill" || key === "stroke") {
      if (val === "none") { out.push(`${key}="none"`); continue; }
      const tok = COLOR[val.toUpperCase()];
      if (!tok) throw new Error(`unmapped colour ${val}`);
      out.push(`${key}={${tok}}`);
      continue;
    }
    if (NUMERIC.has(key)) { out.push(`${key}={${num(val)}}`); continue; }
    out.push(`${key}="${val}"`);
  }
  return { attrs: out, paintOrder };
}

function emit(node, depth) {
  const pad = "  ".repeat(depth);
  if (node.text !== undefined) return `${pad}{${JSON.stringify(node.text)}}`;
  const Tag = TAG[node.tag];
  if (!Tag) throw new Error(`unsupported element <${node.tag}>`);
  usedTags.add(Tag);
  const { attrs, paintOrder } = emitAttrs(node.tag, node.attrs);
  const kids = node.children.map((c) => emit(c, depth + 1)).join("\n");
  const open = attrs.length ? `<${Tag} ${attrs.join(" ")}>` : `<${Tag}>`;
  const one = kids ? `${pad}${open}\n${kids}\n${pad}</${Tag}>` : `${pad}<${Tag} ${attrs.join(" ")} />`;
  if (!paintOrder) return one;
  // paint-order: stroke, fill -> draw the stroked copy first, then the filled one
  const strokeOnly = attrs.filter((a) => !a.startsWith("fill=")).concat('fill="none"');
  const fillOnly = attrs.filter((a) => !a.startsWith("stroke"));
  return [
    `${pad}<${Tag} ${strokeOnly.join(" ")}>`, kids, `${pad}</${Tag}>`,
    `${pad}<${Tag} ${fillOnly.join(" ")}>`, kids, `${pad}</${Tag}>`,
  ].join("\n");
}

/** The same node as a JS object literal for the web: { t, a, c?, text? }. */
function emitWeb(node, depth) {
  const pad = "  ".repeat(depth);
  if (node.text !== undefined) return null; // text is folded into its parent below
  const Tag = TAG[node.tag];
  if (!Tag) throw new Error(`unsupported element <${node.tag}>`);
  const { attrs, paintOrder } = emitAttrs(node.tag, node.attrs);
  // attrs are JSX fragments ("fill={c.ink}", 'rx="12"'); turn them into object entries
  const entries = attrs.map((a) => {
    const m = a.match(/^([a-zA-Z]+)=(?:\{(.*)\}|"(.*)")$/);
    if (!m) throw new Error(`cannot parse attr ${a}`);
    return `${m[1]}: ${m[2] !== undefined ? m[2] : JSON.stringify(m[3])}`;
  });
  const text = node.children.find((c) => c.text !== undefined)?.text;
  const kids = node.children.filter((c) => c.text === undefined).map((c) => emitWeb(c, depth + 1)).join(",\n");
  const one = (es) => `${pad}{ t: ${JSON.stringify(node.tag)}, a: { ${es.join(", ")} }${text !== undefined ? `, text: ${JSON.stringify(text)}` : ""}${kids ? `, c: [\n${kids}\n${pad}]` : ""} }`;
  if (!paintOrder) return one(entries);
  const strokeOnly = entries.filter((e) => !e.startsWith("fill:")).concat('fill: "none"');
  const fillOnly = entries.filter((e) => !e.startsWith("stroke"));
  return `${one(strokeOnly)},\n${one(fillOnly)}`;
}

const manifest = JSON.parse(readFileSync(join(SRC, "manifest.json"), "utf8"));
// The hood is drawn by the hoodie rather than owned, so it has art but no catalogue row.
const SYNTHETIC = ["hood"];
// A "trim" item is drawn by the zebra from its own stripes, so it has a row but no art.
const COMPUTED = manifest.items.filter((i) => i.layer === "trim").map((i) => i.id);
const ids = manifest.items.map((i) => i.id);
const files = readdirSync(SRC).filter((f) => f.endsWith(".svg")).map((f) => f.replace(/\.svg$/, ""));
const missing = ids.filter((i) => !files.includes(i) && !COMPUTED.includes(i));
const extra = files.filter((f) => !ids.includes(f) && !SYNTHETIC.includes(f));
if (missing.length) throw new Error(`manifest lists items with no art: ${missing.join(", ")}`);
if (extra.length) throw new Error(`art with no manifest entry: ${extra.join(", ")}`);
const drawn = [...ids.filter((i) => !COMPUTED.includes(i)), ...SYNTHETIC.filter((f) => files.includes(f))];

const parts = [];
const webParts = [];
const usedTags = new Set();
let nodes = 0;
let layerCount = 0;
for (const id of drawn) {
  const svg = readFileSync(join(SRC, `${id}.svg`), "utf8");
  const tree = parse(svg);
  // Each item's <defs> holds the body clip (the Zebra owns that one, so it is dropped) and,
  // for a couple of items, a clip of their own, which is kept and drawn with the layer.
  const own = tree.filter((n) => n.tag === "defs").flatMap((d) => d.children).filter((n) => n.tag === "clipPath" && n.attrs.id !== "body");
  localClips = new Map(own.map((n) => [n.attrs.id, `zo-${id}-${n.attrs.id}`]));
  const defs = own.length ? [{ tag: "defs", attrs: {}, children: own }] : [];
  // One group per layer the item draws on: <g id="cape"> is its main layer and
  // <g id="cape.front"> a second piece on the other side of the outline.
  const groups = tree.filter((n) => n.tag !== "defs");
  const expected = [id, ...(manifest.items.find((i) => i.id === id)?.extra_layers ?? []).map((p) => `${id}.${p}`)];
  const got = groups.map((g) => g.attrs?.id);
  if (groups.some((g) => g.tag !== "g") || got.join() !== expected.join()) {
    throw new Error(`${id}.svg: expected groups ${expected.join(", ")}, found ${got.join(", ")}`);
  }
  for (const group of groups) {
    const key = group.attrs.id;
    // unwrap the <g id="…"> wrapper so the layer adds no group of its own
    const body = [...(key === id ? defs : []), ...(Object.keys(group.attrs).length === 1 ? group.children : [group])];
    nodes += JSON.stringify(body).match(/"tag"/g)?.length ?? 0;
    layerCount += 1;
    const jsx = body.map((n) => emit(n, 2)).join("\n");
    parts.push(`  ${JSON.stringify(key)}: ({ k, clip, black, c = base }) => (\n    <>\n${jsx}\n    </>\n  ),`);
    const web = body.map((n) => emitWeb(n, 2)).filter(Boolean).join(",\n");
    webParts.push(`  ${JSON.stringify(key)}: ({ k, clip, black, c = base }): OutfitNode[] => [\n${web},\n  ],`);
  }
}

const IMPORT_NAME = { SvgText: "Text as SvgText" };

// The colours a layer draws with. Shared by both outputs, so a silhouette is the same idea in each.
const TONE = `/** Every colour an outfit layer can use. */
export type OutfitTone = {
  ink: string; hide: string; volt: string; pink: string; blush: string; shade: string; shadeSoft: string; white: string;
  team: { blue: string; green: string; purple: string; red: string };
};
const base: OutfitTone = { ...outfit, white: palette.white };

/** One colour for everything: the item as a flat shape, for a milestone that is still locked. */
export const flatTone = (fill: string): OutfitTone => ({
  ink: fill, hide: fill, volt: fill, pink: fill, blush: fill, shade: fill, shadeSoft: fill, white: fill,
  team: { blue: fill, green: fill, purple: fill, red: fill },
});`;
const used = [...usedTags].sort().map((t) => IMPORT_NAME[t] ?? t);

const out = `// GENERATED by scripts/make-outfits.mjs from design/zebra/outfits/*.svg — do not edit.
// Re-run the script after a redraw. ${layerCount} layers (${ids.length} wearable), ${nodes} drawn nodes.
//
// Every layer draws in the full-zebra master space (viewBox 0 -8 320 330); the bust is the
// same space cropped, so one drawing serves both forms. \`k\` scales every stroke so the
// outline thickens as a zebra shrinks; \`clip\` is the clip path torso items are held to
// (the body on a full zebra, the neck on a bust); \`black\` is the Figtree 900 face; \`c\` is
// the palette, which a caller swaps for one flat colour to draw an item as a silhouette.
import type { ReactNode } from "react";
import { ${used.join(", ")} } from "react-native-svg";
import { outfit, palette } from "@bunktab/theme";

${TONE}

export type OutfitLayerProps = { k: number; clip: string; black: string; c?: OutfitTone };
export type OutfitLayer = (p: OutfitLayerProps) => ReactNode;

export const OUTFIT_LAYERS: Record<string, OutfitLayer> = {
${parts.join("\n")}
};

export const OUTFIT_IDS = Object.keys(OUTFIT_LAYERS);
`;
writeFileSync(OUT, out);

const web = `// GENERATED by scripts/make-outfits.mjs from design/zebra/outfits/*.svg — do not edit.
// Re-run the script after a redraw. ${layerCount} layers (${ids.length} wearable), ${nodes} drawn nodes.
//
// The same art as apps/mobile/src/ui/zebra/outfits.generated.tsx, as plain nodes for the
// site's DOM-SVG Zebra (geometry.ts renders the same shape). Every layer draws in the
// full-zebra master space (viewBox 0 -8 320 330); \`k\` scales every stroke; \`clip\` is the
// url(#…) of the clip path torso items are held to; \`black\` is the Figtree 900 face; \`c\` is the
// palette, which a caller swaps for one flat colour to draw an item as a silhouette.
import { outfit, palette } from "@bunktab/theme";

${TONE}

export type OutfitNode = { t: string; a: Record<string, string | number>; c?: OutfitNode[]; text?: string };
export type OutfitLayerProps = { k: number; clip: string; black: string; c?: OutfitTone };
export type OutfitLayer = (p: OutfitLayerProps) => OutfitNode[];

export const OUTFIT_LAYERS: Record<string, OutfitLayer> = {
${webParts.join("\n")}
};

export const OUTFIT_IDS = Object.keys(OUTFIT_LAYERS);
`;
writeFileSync(WEB, web);

// ── the catalog: data and rules, in core, so they can be tested without React ──
// `throat` paints before the head, not after it: a chain, a collar or a camera strap goes
// round the neck and tucks under the muzzle. Painted over the head it cut across the face.
const LAYER_ORDER = { back: 0, torso: 1, trim: 1, skirt: 2, front: 2, throat: 2, hood: 3, face: 5, head: 6 };
const row = (i) => {
  // only an individually purchasable item has a price; pack-only, free and earned have none
  const price = i.status === "paid" ? "0.99" : null;
  const rule = i.status === "earned" ? String(i.price_or_rule).split(":")[0] : null;
  if (LAYER_ORDER[i.layer] === undefined) throw new Error(`${i.id}: unknown layer ${i.layer}`);
  return `  { id: ${JSON.stringify(i.id)}, name: ${JSON.stringify(i.name)}, slot: ${JSON.stringify(i.slot)}, ` +
    `layer: ${JSON.stringify(i.layer)}, drawOrder: ${LAYER_ORDER[i.layer]}, clipped: ${i.clip ? "true" : "false"}, ` +
    `hidesHeadSlot: ${i.hides_head_slot ? "true" : "false"}, status: ${JSON.stringify(i.status)}, ` +
    `price: ${price ? JSON.stringify(price) : "null"}, earnRule: ${rule ? JSON.stringify(rule) : "null"}, ` +
    `packs: ${JSON.stringify(i.in_packs)}, drop: ${i.drop ?? 1}, season: ${i.season ? JSON.stringify(i.season) : "null"}, ` +
    `extraLayers: ${JSON.stringify(i.extra_layers ?? [])}, earnChip: ${i.earn_chip ? JSON.stringify(i.earn_chip) : "null"} },`;
};
const packs = Object.entries(manifest.packs).map(([id, p]) =>
  `  { id: ${JSON.stringify(id)}, name: ${JSON.stringify(p.name)}, price: ${JSON.stringify(p.price)}, ` +
  `items: ${JSON.stringify(p.items)}, group: ${p.group ? JSON.stringify(p.group) : "null"} },`).join("\n");
const seasons = Object.entries(manifest.seasons ?? {}).map(([id, s]) =>
  `  { id: ${JSON.stringify(id)}, name: ${JSON.stringify(s.name)}, back: ${JSON.stringify(s.back)}, ` +
  `starts: ${JSON.stringify(s.starts)}, ends: ${JSON.stringify(s.ends)}, items: ${JSON.stringify(s.items)} },`).join("\n");
const launch = manifest.items.filter((i) => (i.drop ?? 1) === 1).length;

const cat = `// GENERATED by scripts/make-outfits.mjs from design/zebra/outfits/manifest.json — do not edit.
//
// The wardrobe as data: ${ids.length} items in 3 slots (${launch} from launch, ${ids.length - launch} from drop 2),
// ${Object.keys(manifest.packs).length} packs, ${Object.keys(manifest.seasons ?? {}).length} seasons, ${Object.keys(manifest.earn_rules).length} earn rules. A "pack" item is sold only inside a
// pack, so it carries no price of its own and has no store product behind it.
// Prices are here only as the catalogue's view of the tiers; what a person is actually
// charged comes from the store, and what they own comes from the database. Nothing here
// grants anything.
import type { OutfitSlot } from "./outfits";

export type OutfitStatus = "free" | "earned" | "paid" | "pack";
/**
 * Where a layer sits in the paint order. \`back\` is behind the body and the tail (a cape);
 * \`front\` is over the body outline and under the head (a megaphone on its strap); \`trim\`
 * has no art of its own: the zebra draws it from its own stripes, and only once it is Done.
 */
export type OutfitLayerName = "back" | "torso" | "trim" | "skirt" | "front" | "hood" | "throat" | "face" | "head";

export type CosmeticDef = {
  id: string;
  name: string;
  slot: OutfitSlot;
  layer: OutfitLayerName;
  drawOrder: number;
  /** Torso items are held to the body path (full) or the neck path (bust). */
  clipped: boolean;
  /** The hoodie puts its hood up and hides whatever is in the head slot. */
  hidesHeadSlot: boolean;
  status: OutfitStatus;
  price: string | null;
  /** The milestone that grants an earned item. An earned item is never sold or gifted. */
  earnRule: string | null;
  packs: string[];
  /** 1 is the launch wardrobe, 2 is wardrobe drop 2. */
  drop: number;
  /** A seasonal item is on sale only while its drop is live; owners keep it for good. */
  season: string | null;
  /** Second pieces on other layers, drawn from "<id>.<layer>": the cape's clasp, the apron's loop. */
  extraLayers: OutfitLayerName[];
  /** The short half of an earned chip: "Earned | first trip". */
  earnChip: string | null;
};

export type PackDef = { id: string; name: string; price: string; items: string[]; group: string | null };

/** A drop window, month-day to month-day in US Pacific. These are the shipped defaults; the live windows are server settings. */
export type SeasonDef = { id: string; name: string; back: string; starts: string; ends: string; items: string[] };

export const COSMETICS: readonly CosmeticDef[] = [
${manifest.items.map(row).join("\n")}
] as const;

export const PACKS: readonly PackDef[] = [
${packs}
] as const;

export const SEASONS: readonly SeasonDef[] = [
${seasons}
] as const;

/** rule id -> the cosmetic it grants. */
export const EARN_RULES: Readonly<Record<string, string>> = ${JSON.stringify(manifest.earn_rules)};
`;
writeFileSync(CAT, cat);
console.log(`make-outfits: ${ids.length} items, ${nodes} nodes -> ${OUT}`);
console.log(`make-outfits: ${layerCount} layers -> ${WEB}`);
console.log(`make-outfits: ${ids.length} catalogue rows, ${Object.keys(manifest.packs).length} packs -> ${CAT}`);
