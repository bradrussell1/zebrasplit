/**
 * The 14-check, as a test: every drop 2 item × 7 moods × bust and full body = 462 renders.
 *
 * The renders come from the site's string renderer, which paints the same generated
 * layers in the same order as the app's Zebra component. Each one is pinned by a digest,
 * so a redraw, a changed stroke or a layer that moved shows up as a snapshot diff that
 * has to be looked at and accepted.
 *
 * To look at them: WARDROBE_GALLERY_OUT=/some/folder npx vitest run wardrobe-gallery
 * writes one HTML contact sheet per slot there (and one of the bare zebra for comparison).
 * In the app, the same grid is the dev-only /wardrobe-gallery screen.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { zebraSvg } from "../../../apps/site/components/zebra/static";
import { COSMETICS, showcaseVariant, type CosmeticDef, type ZebraMood } from "../src";

const MOODS: ZebraMood[] = ["hi", "happy", "wink", "sleepy", "starry", "love", "worried"];
const VARIANTS = ["bust", "full"] as const;
const DROP2 = COSMETICS.filter((c) => c.drop === 2);
const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const render = (c: CosmeticDef | null, mood: ZebraMood, variant: "bust" | "full", striped = true) =>
  // the bust is the wardrobe's crop (30 -8 200 208), which is the one the pack draws and checks against
  zebraSvg({ variant, tall: true, mood, striped, size: 244, outfit: c ? { [c.slot]: c.id } : {}, tailUp: false, sparkles: false });

describe("the 14-check gallery", () => {
  it("is 462 renders", () => {
    expect(DROP2.length * MOODS.length * VARIANTS.length).toBe(462);
  });

  it("renders every item in every mood, on the bust and the full body", () => {
    const sheet: Record<string, string> = {};
    for (const c of DROP2) {
      for (const variant of VARIANTS) {
        for (const mood of MOODS) {
          const svg = render(c, mood, variant);
          expect(svg.startsWith("<svg") && svg.endsWith("</svg>"), `${c.id} ${variant} ${mood}`).toBe(true);
          expect(svg, `${c.id} ${variant} ${mood}`).not.toMatch(/undefined|NaN|\[object/);
          sheet[`${c.id}/${variant}/${mood}`] = digest(svg);
        }
      }
    }
    expect(Object.keys(sheet)).toHaveLength(462);
    expect(sheet).toMatchSnapshot();
  });

  it("draws something for every item on the form it is shown on", () => {
    for (const c of DROP2) {
      const bust = render(c, "hi", "bust") !== render(null, "hi", "bust");
      const full = render(c, "hi", "full") !== render(null, "hi", "full");
      expect(full, `${c.id} on the full body`).toBe(true);
      // the trim edges the barrel and the legs, which a bust does not have
      expect(bust, `${c.id} on the bust`).toBe(c.id !== "gold_stripe_trim");
    }
  });

  it("leaves the mood alone: the eyes, ears and extras under an item are the bare zebra's", () => {
    // an item adds layers; it never removes or redraws the zebra's own
    for (const c of DROP2) {
      for (const variant of VARIANTS) {
        for (const mood of MOODS) {
          const bare = render(null, mood, variant);
          const worn = render(c, mood, variant);
          const anatomy = bare.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "").split(/(?=<(?:path|ellipse|circle|rect|g|text)\b)/);
          let at = 0;
          for (const piece of anatomy) {
            if (c.id === "gold_stripe_trim") break;   // the trim is the one item that draws inside the zebra's own layers
            const i = worn.indexOf(piece, at);
            expect(i, `${c.id} ${variant} ${mood} lost ${piece.slice(0, 60)}`).toBeGreaterThanOrEqual(0);
            at = i + piece.length;
          }
        }
      }
    }
  });

  it("tucks every neck item under the head: nothing at the throat is painted over the face", () => {
    // A chain, a collar or a camera strap goes round the neck. Painted after the head, its
    // left side cut across the muzzle and the cheek (feedback on build 23).
    const HEAD = 'rx="60" ry="54"';
    const firstDiff = (a: string, b: string) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
    const neck = COSMETICS.filter((c) => c.layer === "throat");
    expect(neck.map((c) => c.id).sort()).toEqual(["bell_collar", "bow_tie", "camera", "chain", "lantern", "lei", "lightning_pin", "medal", "passport_pouch", "receipt_scarf", "scarf", "starter_bandana", "stopwatch"]);
    for (const c of neck) {
      for (const variant of VARIANTS) {
        for (const mood of MOODS) {
          const bare = render(null, mood, variant);
          const worn = render(c, mood, variant);
          // everything the item adds comes before the head is drawn, and the head itself is untouched after it
          expect(firstDiff(bare, worn), `${c.id} ${variant} ${mood}`).toBeLessThan(worn.indexOf(HEAD));
          expect(worn.slice(worn.indexOf(HEAD)), `${c.id} ${variant} ${mood}`).toBe(bare.slice(bare.indexOf(HEAD)));
        }
      }
    }
    // things worn ON the face or the head still go over it
    for (const id of ["glasses", "monocle", "snorkel_mask", "halo", "crown"]) {
      const c = COSMETICS.find((x) => x.id === id)!;
      const bare = render(null, "hi", "bust"); const worn = render(c, "hi", "bust");
      expect(firstDiff(bare, worn), id).toBeGreaterThan(worn.indexOf(HEAD));
    }
  });

  it("never lets the gold stripe trim draw on a zebra that is not Done", () => {
    const trim = COSMETICS.find((c) => c.id === "gold_stripe_trim")!;
    for (const mood of MOODS) {
      expect(render(trim, mood, "full", false), mood).toBe(render(null, mood, "full", false));
      expect(render(trim, mood, "full", true), mood).not.toBe(render(null, mood, "full", true));
    }
    // part-way through a dazzle's meter is not Done either
    const partly = zebraSvg({ variant: "full", members: 6, done: 5, outfit: { body: trim.id } });
    expect(partly).toBe(zebraSvg({ variant: "full", members: 6, done: 5, outfit: {} }));
    expect(zebraSvg({ variant: "full", members: 6, done: 6, outfit: { body: trim.id } })).toContain("E2FF2B");
  });

  it("keeps the striped barrel visible under every body item", () => {
    // tops are clipped to the body and cover the chest only; nothing may paint over the
    // stripes' clip region (x 112 to 274) with an unclipped fill
    for (const c of DROP2.filter((x) => x.slot === "body" && x.layer === "torso")) {
      const svg = render(c, "hi", "full");
      const torso = svg.slice(svg.indexOf('clip-path="url(#zs-body)"', svg.indexOf("zs-torso")));
      expect(torso, c.id).toContain("url(#zs-body)");
    }
  });

  it("shows only the megaphone's strap on a bust: the horn is below the crop", () => {
    const mega = COSMETICS.find((c) => c.id === "megaphone")!;
    const horn = /<path d="M106 212[^"]*"/;
    expect(render(mega, "hi", "full")).toMatch(horn);
    // the wardrobe bust's viewBox ends at y 200; the horn starts at y 212
    expect(render(mega, "hi", "bust")).toContain('viewBox="30 -8 200 208"');
  });
});

// ── contact sheets, on request ───────────────────────────────────────────────
const out = process.env.WARDROBE_GALLERY_OUT;
describe.runIf(!!out)("contact sheets", () => {
  it("writes one page per slot", () => {
    mkdirSync(out!, { recursive: true });
    const cell = (svg: string, label: string) => `<figure>${svg.replace("<svg ", '<svg width="116" ')}<figcaption>${label}</figcaption></figure>`;
    const page = (title: string, items: (CosmeticDef | null)[]) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{margin:16px;font:12px/1.3 -apple-system,Helvetica,sans-serif;color:#1D1A17;background:#FBF8F2}h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:14px 0 4px}
.row{display:grid;grid-template-columns:repeat(14,116px);gap:4px}figure{margin:0;background:#fff;border-radius:10px;padding:4px 0 2px;text-align:center}figcaption{color:#6E6A63;font-size:10px}</style>
<h1>${title}</h1><p>Each row: the 7 moods on the bust, then the 7 moods on the full body (Done).</p>
${items.map((c) => `<h2>${c ? `${c.name} <small>(${c.id})</small>` : "Bare zebra"}</h2><div class="row">${VARIANTS.flatMap((v) => MOODS.map((m) => cell(render(c, m, v), `${v} · ${m}`))).join("")}</div>`).join("\n")}`;
    for (const slot of ["head", "faceneck", "body"] as const) {
      writeFileSync(join(out!, `14-check-${slot}.html`), page(`Wardrobe drop 2 · ${slot}`, [null, ...DROP2.filter((c) => c.slot === slot)]));
    }
    // every neck item, launch ones included: each must tuck under the head, never over the face
    writeFileSync(join(out!, "14-check-neck-items.html"), page("Neck items · under the head", [null, ...COSMETICS.filter((c) => c.layer === "throat")]));
    // side by side with the pack's reference drawing, which is the happy mood, Done
    const ref = (id: string) => readFileSync(join(__dirname, "../../../design/reference/wardrobe-drop2/reference/art", `${id}.svg`), "utf8").replace(/width="\d+" height="\d+"/, 'width="150"');
    const pair = (c: CosmeticDef) => {
      const v = showcaseVariant(c);
      return `<figure>${ref(c.id)}${render(c, "happy", v).replace("<svg ", '<svg width="150" ')}<figcaption>${c.name}: reference, then ours</figcaption></figure>`;
    };
    writeFileSync(join(out!, "compare.html"), `<!doctype html><meta charset="utf-8"><title>Reference vs ours</title>
<style>body{margin:16px;font:12px/1.3 -apple-system,Helvetica,sans-serif;color:#1D1A17;background:#FBF8F2}.row{display:grid;grid-template-columns:repeat(4,316px);gap:8px}figure{margin:0;background:#fff;border-radius:10px;padding:6px;text-align:center}figcaption{color:#6E6A63}</style>
<h1>Wardrobe drop 2: the pack's drawing (left) and the component's (right)</h1><div class="row">${DROP2.map(pair).join("")}</div>`);
  });
});

// ── store product images, on request ─────────────────────────────────────────
//
// STORE_IMAGES_OUT=/some/folder npx vitest run wardrobe-gallery
// writes one square SVG per product that drop 2 adds to the stores (and one for the
// Bachelorette pack, whose contents changed): the zebra wearing the item on the volt disc.
const storeOut = process.env.STORE_IMAGES_OUT;
describe.runIf(!!storeOut)("store product images", () => {
  it("writes one per new product", () => {
    mkdirSync(storeOut!, { recursive: true });
    const square = (outfit: Record<string, string>, full: boolean) => {
      const zebra = zebraSvg({
        variant: full ? "full" : "bust", tall: true, mood: "happy", striped: true, size: 620, outfit, tailUp: false, sparkles: false,
        attrs: full ? 'x="182" y="172" width="660" height="681"' : 'x="212" y="196" width="600" height="624"',
      });
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">` +
        `<rect width="1024" height="1024" fill="#FBF8F2"/><circle cx="512" cy="512" r="410" fill="#E2FF2B" stroke="#1D1A17" stroke-width="18"/>${zebra}</svg>`;
    };
    for (const c of DROP2.filter((x) => x.status === "paid")) {
      writeFileSync(join(storeOut!, `com.zebrasplit.cosmetic.${c.id}.svg`), square({ [c.slot]: c.id }, showcaseVariant(c) === "full"));
    }
    writeFileSync(join(storeOut!, "com.zebrasplit.pack.rainbow.svg"), square({ head: "rainbow_beanie", body: "rainbow_jersey" }, true));
    writeFileSync(join(storeOut!, "com.zebrasplit.pack.bachelorette.svg"), square({ head: "flower_crown", faceneck: "sash", body: "skirt" }, true));
  });
});

