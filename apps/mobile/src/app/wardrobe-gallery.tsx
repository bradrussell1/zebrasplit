/**
 * DEV-only: the 14-check. Every wardrobe drop 2 item × 7 moods × bust and full body, 462
 * renders in all, drawn by the real Zebra component. Not registered in production builds.
 *
 * Open with exp://<lan-ip>:8081/--/wardrobe-gallery.
 *   ?slot=head | faceneck | body   one slot at a time (the default is head: 154 zebras is
 *                                  plenty for one screen, and the slot tabs reach the rest)
 *   ?item=<id>                     one item only
 *   ?drop=1                        the launch wardrobe, for comparison
 *   ?overlay=<id>                  the unlock overlay for that item, over the grid
 *   ?more=<n>                      with ?overlay, the "+N more in your closet" note
 *   ?view=milestones               the Milestones list with sample progress, every state at once
 *
 * The same 462 are pinned by digest in packages/core/test/wardrobe-gallery.test.ts.
 */
import { COSMETICS, OUTFIT_SLOTS, SLOT_LABELS, cosmeticById, wardrobeChip, type CosmeticDef, type OutfitSlot, type ZebraMood } from "@bunktab/core";
import { color, layout, palette, radius, space } from "@bunktab/theme";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, ScrollView, StyleSheet, View } from "react-native";
import type { MilestoneRow } from "@bunktab/core";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MilestonesList } from "@/components/MilestonesList";
import { UnlockOverlay } from "@/components/UnlockOverlay";
import { WardrobeChip } from "@/components/WardrobeChip";
import { ScreenBackground, SegmentedControl, Zebra, ZText } from "@/ui";

const MOODS: ZebraMood[] = ["hi", "happy", "wink", "sleepy", "starry", "love", "worried"];
const VARIANTS = ["bust", "full"] as const;
const SLOTS = new Set<string>(OUTFIT_SLOTS);

/** Sample progress that shows every state the list has: locked, counting, achieved, announced. */
const at = "2026-12-14T10:00:00Z";
const SAMPLE: MilestoneRow[] = [
  { milestone_id: "first_dazzle", progress: 1, achieved_at: at, announced_at: at },
  { milestone_id: "first_done", progress: 1, achieved_at: at, announced_at: null },
  { milestone_id: "friends_joined_3", progress: 2, achieved_at: null, announced_at: null },
  { milestone_id: "itemized_splits_10", progress: 4, achieved_at: null, announced_at: null },
  { milestone_id: "first_quick_pay", progress: 1, achieved_at: at, announced_at: at },
  { milestone_id: "quick_pay_streak_3", progress: 1, achieved_at: null, announced_at: null },
  { milestone_id: "first_trip_settled", progress: 1, achieved_at: at, announced_at: at },
  { milestone_id: "trips_settled_5", progress: 2, achieved_at: null, announced_at: null },
  { milestone_id: "trips_settled_10", progress: 2, achieved_at: null, announced_at: null },
];

export default function WardrobeGallery() {
  const { view } = useLocalSearchParams<{ view?: string }>();
  const insets = useSafeAreaInsets();
  if (!__DEV__) return <Redirect href="/" />;
  if (view === "milestones") {
    return (
      <View style={styles.screen}>
        <ScreenBackground />
        <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + space[12], paddingBottom: insets.bottom + space[32] }]}>
          <MilestonesList rows={SAMPLE} />
        </ScrollView>
      </View>
    );
  }
  return <Gallery />;
}

function Gallery() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ slot?: string; item?: string; drop?: string; overlay?: string; more?: string }>();
  const [slot, setSlot] = useState<OutfitSlot>(SLOTS.has(String(params.slot)) ? (params.slot as OutfitSlot) : "head");
  const [overlay, setOverlay] = useState<string | null>(cosmeticById(params.overlay)?.id ?? null);
  const drop = params.drop === "1" ? 1 : 2;
  const items = params.item
    ? COSMETICS.filter((c) => c.id === params.item)
    : COSMETICS.filter((c) => c.drop === drop && c.slot === slot);
  const total = COSMETICS.filter((c) => c.drop === drop).length * MOODS.length * VARIANTS.length;

  return (
    <View style={styles.screen}>
      <ScreenBackground />
      <FlatList
        data={items}
        keyExtractor={(c) => c.id}
        initialNumToRender={4}
        windowSize={5}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space[12], paddingBottom: insets.bottom + space[32] }]}
        ListHeaderComponent={
          <View style={styles.head}>
            <ZText variant="title2" accessibilityRole="header">The 14-check</ZText>
            <ZText variant="caption" color={color.textSecondary}>
              {`Drop ${drop}: every item in 7 moods, on the bust and on the full body. ${total} renders across the three slots.`}
            </ZText>
            {params.item ? null : (
              <SegmentedControl options={OUTFIT_SLOTS.map((s) => ({ key: s, label: SLOT_LABELS[s] }))} value={slot} onChange={(k) => setSlot(k as OutfitSlot)} />
            )}
          </View>
        }
        renderItem={({ item }) => <ItemRow item={item} onUnlock={() => setOverlay(item.id)} />}
      />
      {overlay ? (
        <UnlockOverlay
          itemId={overlay}
          outfit={{}}
          more={Number(params.more ?? 0) || 0}
          onWear={() => setOverlay(null)}
          onLater={() => setOverlay(null)}
        />
      ) : null}
    </View>
  );
}

function ItemRow({ item, onUnlock }: { item: CosmeticDef; onUnlock: () => void }) {
  return (
    <View style={styles.item} testID={`gallery-${item.id}`}>
      <View style={styles.itemHead}>
        <ZText variant="bodyStrong" onPress={onUnlock} accessibilityRole="button" accessibilityLabel={`Show the unlock overlay for ${item.name}`}>{item.name}</ZText>
        <WardrobeChip chip={wardrobeChip(item)} locked={item.status === "earned"} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
        {VARIANTS.flatMap((variant) => MOODS.map((mood) => (
          <View key={`${variant}-${mood}`} style={styles.cell}>
            <Zebra variant={variant} tall size={variant === "bust" ? 84 : 92} striped mood={mood} outfit={{ [item.slot]: item.id }} decorative />
            <ZText variant="micro" color={color.textMuted}>{`${variant} ${mood}`}</ZText>
          </View>
        )))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: layout.screenGutter, gap: space[10] },
  head: { gap: space[8], paddingHorizontal: space[4], paddingBottom: space[4] },
  item: { backgroundColor: palette.white, borderRadius: radius.card, paddingVertical: space[10], gap: space[6] },
  itemHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space[12] },
  strip: { gap: space[6], paddingHorizontal: space[12] },
  cell: { alignItems: "center", gap: space[2], width: 96 },
});
