import { milestoneById, normalizeOutfit, type MilestoneRow, type Outfit, type PendingUnlock } from "@bunktab/core";
import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { supabase } from "./supabase";

/**
 * Milestones, as the app sees them.
 *
 * The app decides nothing here. Whether a milestone is achieved is worked out in the
 * database, by triggers on the same rows the app's actions write, and the grant (the
 * item landing in your closet) happens there in the same transaction. All this file does
 * is read `user_milestones`, which is yours alone to read and nobody's to write, and tell
 * the server when an unlock has been shown so it is never shown twice.
 */

/** Your milestone rows. A milestone with no row yet is simply locked. */
export async function fetchMilestones(): Promise<MilestoneRow[]> {
  const { data, error } = await supabase
    .from("user_milestones")
    .select("milestone_id, progress, achieved_at, announced_at");
  if (error) return [];
  return (data ?? []) as MilestoneRow[];
}

/** Achieved, not yet announced, and with an item this build knows how to draw. */
export async function fetchPendingUnlocks(): Promise<PendingUnlock[]> {
  const { data, error } = await supabase
    .from("user_milestones")
    .select("milestone_id, achieved_at")
    .not("achieved_at", "is", null)
    .is("announced_at", null)
    .order("achieved_at", { ascending: true });
  if (error) return [];
  return (data ?? []).flatMap((r) => {
    const m = milestoneById(r.milestone_id as string);
    return m?.rewardItemId ? [{ milestoneId: m.id, itemId: m.rewardItemId, achievedAt: r.achieved_at as string }] : [];
  });
}

/** The overlay was answered (either button), or the grant was folded into "+N more". */
export async function announceMilestones(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await supabase.rpc("announce_milestones", { p_ids: ids });
}

/**
 * What you are wearing right now, for the overlay's stage and for "Wear it now".
 *
 * Null means it could not be read, which is not the same as wearing nothing. set_outfit
 * replaces all three slots, so a caller that mistook "unknown" for "bare" would take
 * off everything else the person had on. Nobody may write an outfit built on a null.
 */
export async function fetchMyOutfit(): Promise<Outfit | null> {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (authError || !uid) return null;
  const { data, error } = await supabase.from("user_outfit").select("head, faceneck, body").eq("user_id", uid).maybeSingle();
  if (error) return null;
  return normalizeOutfit(data as Outfit | null);
}

/** The Milestones list on the Zebra tab. Reloads whenever an unlock has just been answered. */
export function useMilestones(): { rows: MilestoneRow[]; loading: boolean; reload: () => Promise<void> } {
  const [rows, setRows] = useState<MilestoneRow[]>([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setRows(await fetchMilestones());
    setLoading(false);
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => onWardrobeChanged(() => { void reload(); }), [reload]);
  return { rows, loading, reload };
}

// ── asking for a check ───────────────────────────────────────────────────────
//
// An unlock is shown after the action that earned it has finished: after the expense
// sheet has closed, after the Done animation has played. Most actions end with a screen
// change, which the host watches for on its own. The ones that happen in place (tapping
// Done, marking a payment paid) ask for a look here, with a delay long enough for their
// own animation to play out first.

type Listener = (delayMs: number) => void;
const checkListeners = new Set<Listener>();

export function requestUnlockCheck(delayMs = 1400): void {
  for (const l of checkListeners) l(delayMs);
}
export function onUnlockCheckRequested(l: Listener): () => void {
  checkListeners.add(l);
  return () => { checkListeners.delete(l); };
}

// ── the wardrobe changed under a screen that is showing it ───────────────────

const wardrobeListeners = new Set<() => void>();
/** An unlock was worn or acknowledged: closets and milestone lists should read again. */
export function wardrobeChanged(): void {
  for (const l of wardrobeListeners) l();
}
export function onWardrobeChanged(l: () => void): () => void {
  wardrobeListeners.add(l);
  return () => { wardrobeListeners.delete(l); };
}

// ── payment handoff ──────────────────────────────────────────────────────────
//
// An unlock must never appear while someone is being handed to Venmo, Cash App or
// PayPal. Marking a payment paid can itself earn something (the lightning pin), and the
// grant may land while the other app is in front. So the moment the app opens a payment
// link it raises this flag, and the flag stays up until the app has been away and come
// back. If the other app never opens (no app installed, the link failed), the flag times
// out by itself rather than holding every unlock hostage.

let handoffAt = 0;
let handoffLeft = false;
const HANDOFF_TIMEOUT_MS = 20_000;

AppState.addEventListener("change", (next) => {
  if (handoffAt === 0) return;
  if (next !== "active") { handoffLeft = true; return; }
  if (handoffLeft) { handoffAt = 0; handoffLeft = false; }
});

/** Call immediately before opening a payment app. */
export function beginPaymentHandoff(): void {
  handoffAt = Date.now();
  handoffLeft = false;
}

/** True from the moment a payment link is opened until the person is back in the app. */
export function inPaymentHandoff(): boolean {
  if (handoffAt === 0) return false;
  if (!handoffLeft && Date.now() - handoffAt > HANDOFF_TIMEOUT_MS) { handoffAt = 0; return false; }
  return true;
}
