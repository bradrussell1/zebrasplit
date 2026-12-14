import { milestoneList, showcaseVariant, type MilestoneRow as Row, type MilestoneView } from "@bunktab/core";
import { color, palette, radius, size, space } from "@bunktab/theme";
import { StyleSheet, View } from "react-native";
import { Card, Icon, Zebra, ZText } from "@/ui";

/**
 * The Milestones list on the Zebra tab: every outfit that is earned rather than bought,
 * grouped First trip, The herd, Mastery, Settling, Loyalty, as the drop 2 board groups
 * them. Each row is the item (a flat silhouette until it is yours, full colour after),
 * its name, what it takes, and either how far along you are or a check.
 *
 * It shows what the server has decided. `rows` is `user_milestones` as read; a milestone
 * with no row is simply locked.
 */
export function MilestonesList({ rows }: { rows: readonly Row[] }) {
  return (
    <>
      <View style={styles.head}>
        <ZText variant="title2" accessibilityRole="header">Milestones</ZText>
        <ZText variant="caption" color={color.textSecondary}>
          Earned outfits are never for sale. Use Zebrasplit and they arrive on their own.
        </ZText>
      </View>
      {milestoneList(rows).map((g) => (
        <Card key={g.group} style={styles.group}>
          <ZText variant="overline" color={color.textMuted}>{g.label}</ZText>
          {g.items.map((m) => <MilestoneRow key={m.def.id} m={m} />)}
        </Card>
      ))}
    </>
  );
}

function MilestoneRow({ m }: { m: MilestoneView }) {
  const c = m.reward;
  if (!c) return null;
  const variant = showcaseVariant(c);
  const status = m.done ? "earned" : m.progressLabel ? `${m.progressLabel.replace(" / ", " of ")} so far` : "not earned yet";
  return (
    <View style={styles.earnRow} accessible accessibilityLabel={`${c.name}. ${m.def.label}. ${status}.`}>
      <View style={styles.earnArt}>
        <Zebra variant={variant} tall size={variant === "full" ? 54 : 52} striped mood={m.done ? "happy" : "hi"} outfit={{ [c.slot]: c.id }} silhouette={!m.done} decorative />
      </View>
      <View style={styles.flex}>
        <ZText variant="bodyStrong" color={m.done ? color.text : color.textSecondary}>{c.name}</ZText>
        <ZText variant="caption" color={color.textMuted}>{m.def.label}</ZText>
      </View>
      {m.done ? (
        <View style={styles.check}><Icon name="check" size={14} stroke={3} /></View>
      ) : m.progressLabel ? (
        <ZText variant="captionStrong" tabular color={color.textSecondary}>{m.progressLabel}</ZText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  head: { paddingHorizontal: space[4], gap: space[4], marginTop: space[8] },
  group: { gap: space[10] },
  earnRow: { flexDirection: "row", alignItems: "center", gap: space[12] },
  earnArt: { width: size.iconTile + space[14], alignItems: "center" },
  check: { width: size.avatarSmall, height: size.avatarSmall, borderRadius: radius.pill, backgroundColor: palette.volt, alignItems: "center", justifyContent: "center" },
});
