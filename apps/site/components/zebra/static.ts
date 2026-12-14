/**
 * The zebra as a static SVG string: OG images (next/og), favicons, and anywhere the mascot
 * doesn't animate or change mood. Same geometry as Zebra.tsx via geometry.ts.
 */
import type { Outfit, OutfitLayerSpec, ZebraMood } from "@bunktab/core";
import { outfitLayers, stripeLayout, ZEBRA_STRIPE } from "@bunktab/core";
import { zebra as z } from "@bunktab/theme";
import { bodyFill, BUST_TALL_VIEWBOX, BUST_VIEWBOX, ears, eyes, FULL_VIEWBOX, head, legs, mane, neckStripes, nodesToString, outline, shadow, sparkles, strokeScale, sweatDrop, tail, trimLine, tuft, zs, BODY_PATH, NECK_PATH } from "./geometry";
import { OUTFIT_LAYERS, type OutfitNode } from "./outfits.generated";

export type StaticZebraOptions = {
  variant?: "full" | "bust";
  /** Bust only: the wardrobe's lower crop, so an item hanging from the neck is in the picture. */
  tall?: boolean;
  mood?: ZebraMood;
  members?: number;
  done?: number;
  /** One zebra in a herd: all six stripes or none. Wins over members/done. */
  striped?: boolean;
  /** What it's wearing, painted in the catalogue's order, exactly as Zebra.tsx paints it. */
  outfit?: Outfit | null;
  /** Nominal rendered width in px; only affects the stroke weight rule. */
  size?: number;
  tailUp?: boolean;
  sparkles?: boolean;
  /** Extra attributes on the root <svg>. */
  attrs?: string;
};

const ATTR: Record<string, string> = {
  strokeWidth: "stroke-width", strokeLinejoin: "stroke-linejoin", strokeLinecap: "stroke-linecap", strokeOpacity: "stroke-opacity",
  strokeDasharray: "stroke-dasharray", fillOpacity: "fill-opacity", clipPath: "clip-path", fontSize: "font-size",
  fontWeight: "font-weight", fontFamily: "font-family", textAnchor: "text-anchor",
};
const esc = (v: string | number) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** An outfit layer's nodes as markup: the same tree Zebra.tsx renders with createElement. */
function outfitToString(nodes: OutfitNode[]): string {
  return nodes
    .map((n) => {
      const attrs = Object.entries(n.a).map(([k, v]) => ` ${ATTR[k] ?? k}="${esc(v)}"`).join("");
      return `<${n.t}${attrs}>${n.c ? outfitToString(n.c) : n.text !== undefined ? esc(n.text) : ""}</${n.t}>`;
    })
    .join("");
}

export function zebraSvg({ variant = "bust", tall, mood = "hi", members = 6, done = 0, striped, outfit, size = 244, tailUp, sparkles: wantSparkles, attrs = "" }: StaticZebraOptions = {}): string {
  const bust = variant === "bust";
  const vb = bust ? (tall ? BUST_TALL_VIEWBOX : BUST_VIEWBOX) : FULL_VIEWBOX;
  const sw = strokeScale(size);
  const up = tailUp ?? (!bust && mood === "starry");
  const m = striped === undefined ? members : ZEBRA_STRIPE.six.length;
  const d = striped === undefined ? done : striped ? ZEBRA_STRIPE.six.length : 0;
  const allIn = m > 0 && d >= m;
  const look = outfitLayers(outfit);
  const clip = `url(#${bust ? "zs-neck" : "zs-body"})`;
  const wears = (spec: OutfitLayerSpec) => {
    const art = OUTFIT_LAYERS[spec.id];
    return art ? `<g>${outfitToString(art({ k: sw, clip, black: "Figtree, sans-serif" }))}</g>` : "";
  };
  const worn = (order: number) => look.filter((l) => l.drawOrder === order).map(wears).join("");
  // gold stripe trim: drawn from the zebra's own stripes, and only on a zebra that is Done
  const trimmed = !bust && allIn && look.some((l) => l.layer === "trim");
  const parts: string[] = [];
  parts.push(`<defs><clipPath id="zs-torso"><rect x="${ZEBRA_STRIPE.clip.x}" y="${ZEBRA_STRIPE.clip.y}" width="${ZEBRA_STRIPE.clip.width}" height="${ZEBRA_STRIPE.clip.height}" rx="${ZEBRA_STRIPE.clip.rx}"/></clipPath><clipPath id="zs-body"><path d="${BODY_PATH}"/></clipPath><clipPath id="zs-neck"><path d="${NECK_PATH}"/></clipPath></defs>`);
  if (!bust) parts.push(nodesToString(shadow()));
  parts.push(worn(0));
  if (!bust) parts.push(nodesToString(tail(up, sw)), nodesToString(legs(sw, trimmed)));
  parts.push(nodesToString(mane(sw)), nodesToString(bodyFill(bust)));
  if (!bust) {
    const stripes = stripeLayout(m, d)
      .map((s) => {
        const x = s.cx - s.width / 2;
        return `<g transform="rotate(${ZEBRA_STRIPE.angleDeg} ${s.cx} ${ZEBRA_STRIPE.pivotY})"><rect x="${x}" y="${ZEBRA_STRIPE.top}" width="${s.width}" height="${ZEBRA_STRIPE.height}" rx="${s.width / 2}" fill="${s.done ? z.ink : z.ghostStripe}"/></g>`;
      })
      .join("");
    parts.push(`<g clip-path="url(#zs-torso)">${stripes}</g>`);
    parts.push(`<g clip-path="url(#zs-body)">${nodesToString(neckStripes(false, sw))}</g>`);
  } else parts.push(nodesToString(neckStripes(true, sw)));
  parts.push(worn(1), nodesToString(outline(bust, sw)));
  if (trimmed) parts.push(nodesToString(trimLine(sw)));
  parts.push(worn(2));
  const earMarkup = ears(mood, sw).map((ear) => `<g transform="${ear.transform}">${nodesToString(ear.nodes)}</g>`).join("");
  parts.push(earMarkup, nodesToString(head(mood, sw)));
  parts.push(nodesToString(eyes(mood, sw)), nodesToString(tuft(sw)));
  // hood, throat, face and head items go over the eyes; the ears poke back out of a hood
  for (const l of look.filter((x) => x.drawOrder >= 3)) parts.push(wears(l), l.layer === "hood" ? earMarkup : "");
  // mood extras draw above the outfit, never under it
  if (mood === "worried") parts.push(nodesToString(sweatDrop(sw)));
  if (!bust && (wantSparkles || (allIn && mood === "starry"))) parts.push(nodesToString(sparkles(sw)));
  if (mood === "sleepy") parts.push(nodesToString(zs()));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.x} ${vb.y} ${vb.w} ${vb.h}" ${attrs}>${parts.join("")}</svg>`;
}

export const zebraDataUri = (o: StaticZebraOptions = {}) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(zebraSvg(o))}`;
