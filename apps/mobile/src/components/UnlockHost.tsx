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

type Showing = PendingUnlock & { more: number };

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
      // folded grants are in the closet already; they just don't get a card of their own
      if (plan.fold.length) void announceMilestones(plan.fold.map((p) => p.milestoneId));
      if (plan.show.length === 0) return;
      const worn = await fetchMyOutfit();
      // the world may have moved while we were asking
      if (AppState.currentState !== "active" || inPaymentHandoff() || BUSY_ROUTE.test(path.current)) return;
      setOutfit(worn);
      setQueue(plan.show);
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
      const next = wearUnlocked(outfit, done.itemId);
      const { error } = await supabase.rpc("set_outfit", { p_head: next.head ?? null, p_faceneck: next.faceneck ?? null, p_body: next.body ?? null });
      setBusy(false);
      if (error) show({ message: "Couldn't put it on just now. It's in your closet." });
      else worn = next;
    }
    track(wear ? "unlock_overlay_wear" : "unlock_overlay_dismiss", { milestone_id: done.milestoneId, item_id: done.itemId });
    void announceMilestones([done.milestoneId]).then(wardrobeChanged);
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
