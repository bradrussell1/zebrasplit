import { planUnlocks, wearUnlocked, type Outfit, type PendingUnlock } from "@bunktab/core";
import { usePathname } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { UnlockOverlay } from "@/components/UnlockOverlay";
import { track } from "@/lib/analytics";
import { announceMilestones, fetchMyOutfit, fetchPendingUnlocks, inPaymentHandoff, onUnlockCheckRequested, wardrobeChanged } from "@/lib/milestones";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/ui";

/**
 * The unlock overlay's queue, mounted once for the signed-in app.
 *
 * It looks for grants the server has made and the person has not been shown, and shows
 * them one at a time in the order they were earned. When it looks:
 *
 *   - shortly after the app opens, and whenever it comes back to the foreground;
 *   - after every screen change, which is how "after the expense sheet closes" happens;
 *   - when a screen asks (tapping Done and marking a payment happen in place).
 *
 * When it holds back:
 *
 *   - while an expense or a receipt is still being entered: the unlock waits for the sheet
 *     to close;
 *   - during a payment handoff. If the grant arrives while Venmo, Cash App or PayPal is in
 *     front, it is shown when the person is back;
 *   - once three have been shown this session. Anything else stays pending for next time,
 *     unless more than three were waiting at once, in which case the rest are folded into
 *     a "+N more in your closet" note on the third (core: planUnlocks).
 */

/** How many overlays this launch has shown. Module-level: a remount must not reset it. */
let shownThisSession = 0;

/** Screens where something is mid-entry and an overlay would land on top of it. */
const BUSY_ROUTE = /\/(expense|receipt)(\/|$)/;

/** One overlay. The last of a flood also carries the grants folded into its "+N more" note. */
type Showing = PendingUnlock & { more: number; folded: string[] };

export function UnlockHost() {
  const pathname = usePathname();
  const { show } = useToast();
  const [queue, setQueue] = useState<Showing[]>([]);
  const [outfit, setOutfit] = useState<Outfit>({});
  const [busy, setBusy] = useState(false);
  const checking = useRef(false);
  const queued = useRef(0);
  const path = useRef(pathname);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // kept in refs so the timer-driven check reads the latest without being re-created
  useEffect(() => { path.current = pathname; }, [pathname]);
  useEffect(() => { queued.current = queue.length; }, [queue.length]);

  const check = useCallback(async () => {
    if (checking.current || queued.current > 0) return;
    if (AppState.currentState !== "active" || inPaymentHandoff() || BUSY_ROUTE.test(path.current)) return;
    checking.current = true;
    try {
      const pending = await fetchPendingUnlocks();
      if (pending.length === 0) return;
      const plan = planUnlocks(pending, shownThisSession);
      if (plan.show.length === 0) return;
      // only for the stage: an outfit that could not be read is drawn bare, never written
      const worn = await fetchMyOutfit();
      // the world may have moved while we were asking
      if (AppState.currentState !== "active" || inPaymentHandoff() || BUSY_ROUTE.test(path.current)) return;
      setOutfit(worn ?? {});
      // Folded grants are in the closet already and get no card of their own. They are
      // announced when the card that mentions them is answered, not before: until someone
      // has read "+N more in your closet", those unlocks have not been announced.
      const folded = plan.fold.map((p) => p.milestoneId);
      setQueue(plan.show.map((p) => ({ ...p, folded: p.more > 0 ? folded : [] })));
    } finally {
      checking.current = false;
    }
  }, []);

  const checkSoon = useCallback((delayMs: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void check(); }, delayMs);
  }, [check]);

  // on open, and after every screen change (the sheet closing is a screen change)
  useEffect(() => { checkSoon(900); }, [pathname, checkSoon]);
  // when a screen says something in place just finished
  useEffect(() => onUnlockCheckRequested(checkSoon), [checkSoon]);
  // back from another app: this is where a deferred payment-handoff unlock appears
  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => { if (next === "active") checkSoon(700); });
    return () => { sub.remove(); if (timer.current) clearTimeout(timer.current); };
  }, [checkSoon]);

  const current = queue[0];
  // shown is counted and logged once per overlay, when it actually appears
  const seen = useRef<string | null>(null);
  const answered = useRef<string | null>(null);
  useEffect(() => {
    if (!current || seen.current === current.milestoneId) return;
    seen.current = current.milestoneId;
    shownThisSession += 1;
    track("unlock_overlay_shown", { milestone_id: current.milestoneId, item_id: current.itemId });
  }, [current]);

  if (!current) return null;

  /** Both buttons end the same way: this unlock is announced and never shown again. */
  async function finish(wear: boolean) {
    if (busy || !current) return;
    // a second tap on the same card must not answer the next one too
    if (answered.current === current.milestoneId) return;
    answered.current = current.milestoneId;
    const done = current;
    let worn = outfit;
    if (wear) {
      setBusy(true);
      // set_outfit replaces all three slots, so read what is on right now and change one.
      // If that cannot be read, nothing is written: better a hat left in the closet than
      // the rest of the outfit taken off.
      const now = await fetchMyOutfit();
      const next = now ? wearUnlocked(now, done.itemId) : null;
      const { error } = next
        ? await supabase.rpc("set_outfit", { p_head: next.head ?? null, p_faceneck: next.faceneck ?? null, p_body: next.body ?? null })
        : { error: true };
      setBusy(false);
      if (error || !next) show({ message: "Couldn't put it on just now. It's in your closet." });
      else worn = next;
    }
    track(wear ? "unlock_overlay_wear" : "unlock_overlay_dismiss", { milestone_id: done.milestoneId, item_id: done.itemId });
    void announceMilestones([done.milestoneId, ...done.folded]).then(wardrobeChanged);
    setOutfit(worn);
    setQueue((q) => q.slice(1));
  }

  return (
    <UnlockOverlay
      key={current.milestoneId}
      itemId={current.itemId}
      outfit={outfit}
      more={current.more}
      busy={busy}
      onWear={() => { void finish(true); }}
      onLater={() => { void finish(false); }}
    />
  );
}
