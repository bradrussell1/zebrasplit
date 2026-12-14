import type { WardrobeChip as Chip, WardrobeChipKind } from "@bunktab/core";
import { palette, radius, size } from "@bunktab/theme";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Icon, ZText } from "@/ui";

/**
 * The tag on a wardrobe tile (Wardrobe-Drop2 board). One style per way of getting an item:
 *
 *   Earned    ink, volt text       "Earned | first trip", with a lock until it is earned
 *   $0.99     volt, ink text       the store's own price string
 *   Pack      blush, deep pink     the pack's name
 *   Seasonal  white, ink outline   "Winter drop", or "Back next winter" out of season
 *   Free      sand, ink text
 *
 * The label comes from wardrobeChip() in core, which is also where the " | " lives.
 */
const FILL: Record<WardrobeChipKind, string> = {
  earned: palette.ink,
  price: palette.volt,
  pack: palette.blush,
  seasonal: palette.white,
  free: palette.sand,
};
const INK: Record<WardrobeChipKind, string> = {
  earned: palette.volt,
  price: palette.ink,
  pack: palette.blushTextDeep,
  seasonal: palette.ink,
  free: palette.ink,
};

export function WardrobeChip({ chip, locked, style }: { chip: Chip; locked?: boolean; style?: StyleProp<ViewStyle> }) {
  if (!chip.label) return null;
  return (
    <View style={[styles.chip, { backgroundColor: FILL[chip.kind] }, chip.kind === "seasonal" ? styles.outlined : styles.plain, style]}>
      {locked && chip.kind === "earned" ? <Icon name="lock" size={size.chip.lock} color={INK.earned} stroke={2.6} /> : null}
      <ZText variant="chip" color={INK[chip.kind]} numberOfLines={1}>{chip.label}</ZText>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row", alignItems: "center", gap: size.chip.gap, maxWidth: "100%",
    borderRadius: radius.pill, paddingVertical: size.chip.paddingV, paddingHorizontal: size.chip.paddingH,
    borderWidth: size.chip.outline,
  },
  // every chip carries the same border width so a row of them lines up; only one shows it
  plain: { borderColor: "transparent" },
  outlined: { borderColor: palette.ink },
});
