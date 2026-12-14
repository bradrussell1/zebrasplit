import { cosmeticById, moreInClosetLabel, showcaseVariant, unlockAnnouncement, wearUnlocked, type Outfit } from "@bunktab/core";
import { color, layout, motion, palette, radius, shadow, size, space } from "@bunktab/theme";
import { useEffect, useRef } from "react";
import { AccessibilityInfo, Modal, Pressable, StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { Button, Press, Zebra, ZText, haptic, useReducedMotion } from "@/ui";

/**
 * The unlock overlay (design/reference/wardrobe-drop2/reference/Unlock-Overlay.dc.html).
 *
 * "Congrats! You've unlocked {item}", the person's own zebra wearing it, and two ways
 * out: "Wear it now" and "Not now". This component only draws and reports the tap; what
 * a tap does (equip, mark announced, move to the next one) is UnlockHost's business.
 *
 * It is a modal on purpose. Tapping the scrim does nothing, so nobody dismisses an unlock
 * by accident, and the Android back button means "Not now". A screen reader is told what
 * was unlocked the moment it opens and cannot wander behind it.
 *
 * Motion: the scrim fades in over 200 ms; the card pops (0.82 → 1.04 → 1) over 420 ms on
 * the spring curve; the zebra hops once 300 ms later; twelve confetti bars fall once; the
 * two sparkles twinkle. Under Reduce Motion none of that happens and it is simply there.
 */
export type UnlockOverlayProps = {
  itemId: string;
  /** What the person is wearing now; the stage shows this with the new item put on. */
  outfit: Outfit;
  /** Folded grants: "+N more in your closet" under the line, on the last overlay of a flood. */
  more?: number;
  /** "Wear it now" is saving. */
  busy?: boolean;
  onWear: () => void;
  onLater: () => void;
};

const bez = (b: readonly number[]) => Easing.bezier(b[0]!, b[1]!, b[2]!, b[3]!);
const U = motion.unlock;

/** The board's twelve bars: where each lands (before the fall), how far it turns, when it leaves, its colour. */
const BARS: readonly (readonly [x: number, y: number, deg: number, delay: number, fill: string])[] = [
  [-120, -150, -30, 0, palette.volt], [120, -160, 40, 50, palette.pink], [-60, -190, 15, 100, palette.ink],
  [70, -200, -50, 20, palette.volt], [-150, -80, 60, 80, palette.pink], [150, -90, -20, 120, palette.ink],
  [-30, -210, 80, 60, palette.pink], [30, -180, -70, 100, palette.volt], [-100, -120, 25, 140, palette.volt],
  [100, -130, -40, 40, palette.pink], [-140, -30, 50, 90, palette.ink], [140, -40, -15, 110, palette.volt],
];
/** Where the bars start, measured down from the top of the card. */
const BURST_TOP = 110;

export function UnlockOverlay({ itemId, outfit, more = 0, busy, onWear, onLater }: UnlockOverlayProps) {
  const reduced = useReducedMotion();
  const item = cosmeticById(itemId);
  const name = item?.name ?? "";

  const scrim = useSharedValue(0);
  const pop = useSharedValue(0);
  const scale = useSharedValue<number>(U.pop.from);
  const hopY = useSharedValue(0);
  const hopTilt = useSharedValue(0);

  useEffect(() => {
    if (!item) return;
    haptic.success();
    AccessibilityInfo.announceForAccessibility(unlockAnnouncement(name));
    if (reduced) { scrim.value = 1; pop.value = 1; scale.value = 1; return; }
    scrim.value = withTiming(1, { duration: U.scrimIn, easing: Easing.out(Easing.ease) });
    pop.value = withTiming(1, { duration: U.pop.duration * 0.6 });
    // 0.82 → 1.04 at 60 % → 1, on the overshoot curve
    scale.value = withSequence(
      withTiming(U.pop.over, { duration: U.pop.duration * 0.6, easing: bez(U.pop.bezier) }),
      withTiming(1, { duration: U.pop.duration * 0.4, easing: Easing.out(Easing.ease) }),
    );
    // one hop: up 14 leaning left, down, a smaller one leaning right, down
    const d = U.hop.duration;
    const ease = Easing.inOut(Easing.ease);
    hopY.value = withDelay(U.hop.delay, withSequence(
      withTiming(U.hop.peak1, { duration: d * 0.3, easing: ease }), withTiming(0, { duration: d * 0.25, easing: ease }),
      withTiming(U.hop.peak2, { duration: d * 0.17, easing: ease }), withTiming(0, { duration: d * 0.28, easing: ease }),
    ));
    hopTilt.value = withDelay(U.hop.delay, withSequence(
      withTiming(U.hop.tilt1, { duration: d * 0.3, easing: ease }), withTiming(0, { duration: d * 0.25, easing: ease }),
      withTiming(U.hop.tilt2, { duration: d * 0.17, easing: ease }), withTiming(0, { duration: d * 0.28, easing: ease }),
    ));
    // a new item, a new entrance: the host shows one overlay after another in the same modal
  }, [itemId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Overlays can follow one another, and the next card's buttons sit exactly where the last
  // one's were. A tap is only heard once the card has finished arriving, so a double tap on
  // "Not now" cannot dismiss an unlock nobody has seen yet.
  const armed = useRef(false);
  useEffect(() => {
    armed.current = false;
    const t = setTimeout(() => { armed.current = true; }, U.pop.duration + U.settle);
    return () => clearTimeout(t);
  }, [itemId]);
  const whenArmed = (fn: () => void) => () => { if (armed.current) fn(); };

  const scrimStyle = useAnimatedStyle(() => ({ opacity: scrim.value }));
  const cardStyle = useAnimatedStyle(() => ({ opacity: pop.value, transform: [{ scale: scale.value }] }));
  const hopStyle = useAnimatedStyle(() => ({ transform: [{ translateY: hopY.value }, { rotate: `${hopTilt.value}deg` }] }));

  if (!item) return null;
  const variant = showcaseVariant(item);
  const moreLabel = moreInClosetLabel(more);

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={whenArmed(onLater)} accessibilityViewIsModal>
      <View style={styles.host}>
        {/* the scrim swallows taps: an unlock is never dismissed by accident */}
        <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]}>
          <Pressable style={StyleSheet.absoluteFill} accessible={false} importantForAccessibility="no" onPress={() => {}} />
        </Animated.View>

        <Animated.View style={[styles.card, cardStyle]} accessibilityViewIsModal testID="unlock-overlay">
          {reduced ? null : (
            <View pointerEvents="none" style={styles.burst} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {BARS.map((bar, i) => <Bar key={`${itemId}-${i}`} bar={bar} />)}
            </View>
          )}

          {/* the zebra is decoration here: the words below say everything */}
          <View style={styles.stage} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={styles.disc} />
            <Animated.View style={[styles.zebra, hopStyle]}>
              <Zebra
                variant={variant}
                tall
                size={variant === "bust" ? size.unlock.zebraBust : size.unlock.zebraFull}
                striped
                mood="happy"
                outfit={wearUnlocked(outfit, item.id)}
                decorative
              />
            </Animated.View>
            <Sparkle fill={palette.pink} box={size.unlock.sparkle} style={styles.sparkleLeft} reduced={reduced} delay={0} />
            <Sparkle fill={palette.volt} box={size.unlock.sparkle - 4} style={styles.sparkleRight} reduced={reduced} delay={U.twinkle.offset} />
          </View>

          <ZText variant="unlockTitle" accessibilityRole="header">Congrats!</ZText>
          <ZText variant="unlockBody" color={color.textSecondary} style={styles.line} accessibilityLabel={`You've unlocked ${name}`}>
            {"You’ve unlocked "}
            <ZText variant="unlockBodyStrong" color={color.text}>{name}</ZText>
          </ZText>
          {moreLabel ? <ZText variant="captionStrong" color={color.textMuted} style={styles.more}>{moreLabel}</ZText> : null}

          <Button label="Wear it now" height={size.unlock.cta} loading={busy} onPress={whenArmed(onWear)} style={styles.wear} accessibilityLabel={`Wear ${name} now`} />
          <Press onPress={whenArmed(onLater)} scaleTo={0.97} disabled={busy} accessibilityRole="button" accessibilityLabel="Not now" style={styles.later}>
            <ZText variant="bodyStrong" color={color.textMuted}>Not now</ZText>
          </Press>
        </Animated.View>
      </View>
    </Modal>
  );
}

/** One confetti bar: leaves the middle of the stage, flies out, then falls and fades. */
function Bar({ bar }: { bar: (typeof BARS)[number] }) {
  const [x, y, deg, delay, fill] = bar;
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(U.confetti.delay + delay, withTiming(1, { duration: U.confetti.duration, easing: bez(U.confetti.bezier) }));
  }, [t, delay]);
  const a = useAnimatedStyle(() => ({
    opacity: t.value === 0 ? 0 : t.value < 0.12 ? t.value / 0.12 : 1 - (t.value - 0.12) / 0.88,
    transform: [{ translateX: x * t.value }, { translateY: (y + U.confetti.fall) * t.value }, { rotate: `${deg * t.value}deg` }],
  }));
  return <Animated.View style={[styles.bar, { backgroundColor: fill }, a]} />;
}

/** A four-point sparkle that breathes between full size and 60 %. */
function Sparkle({ fill, box, style, reduced, delay }: { fill: string; box: number; style: object; reduced: boolean; delay: number }) {
  const v = useSharedValue(1);
  useEffect(() => {
    if (reduced) { v.value = 1; return; }
    const half = U.twinkle.period / 2;
    v.value = withDelay(delay, withRepeat(withSequence(
      withTiming(U.twinkle.minScale, { duration: half, easing: Easing.inOut(Easing.ease) }),
      withTiming(1, { duration: half, easing: Easing.inOut(Easing.ease) }),
    ), -1, false));
  }, [reduced, delay, v]);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: v.value }] }));
  return (
    <Animated.View pointerEvents="none" style={[styles.sparkle, style, a]}>
      <Svg width={box} height={box} viewBox="-10 -10 20 20">
        <Path d="M0 -9 L2.6 -2.6 L9 0 L2.6 2.6 L0 9 L-2.6 2.6 L-9 0 L-2.6 -2.6 Z" fill={fill} stroke={palette.ink} strokeWidth={1.8} strokeLinejoin="round" />
      </Svg>
    </Animated.View>
  );
}

const C = layout.unlockCard;
const S = size.unlock;
const inset = (S.stage - S.disc) / 2;

const styles = StyleSheet.create({
  host: { flex: 1, justifyContent: "center", paddingHorizontal: C.margin },
  scrim: { backgroundColor: color.scrimStrong },
  card: {
    backgroundColor: palette.white, borderRadius: radius.overlay, alignItems: "center", gap: C.gap,
    paddingTop: C.paddingTop, paddingHorizontal: C.paddingSide, paddingBottom: C.paddingBottom,
    ...shadow.overlay,
  },
  burst: { position: "absolute", left: 0, right: 0, top: BURST_TOP, height: 0, alignItems: "center" },
  bar: { position: "absolute", width: U.confetti.bar.width, height: U.confetti.bar.height, borderRadius: U.confetti.bar.radius },
  stage: { width: S.stage, height: S.stage, marginBottom: space[8] },
  disc: {
    position: "absolute", left: inset, top: inset, width: S.disc, height: S.disc, borderRadius: radius.pill,
    backgroundColor: palette.volt, borderWidth: S.ring, borderColor: palette.ink,
  },
  // the zebra stands in the disc with its ears poking out of the top
  zebra: { position: "absolute", left: 0, right: 0, bottom: inset + S.ring + space[4], alignItems: "center" },
  sparkle: { position: "absolute" },
  // the board's two positions inside the 176 stage: pink top left, volt top right
  sparkleLeft: { left: S.sparkles.pink.left, top: S.sparkles.pink.top },
  sparkleRight: { left: S.sparkles.volt.left, top: S.sparkles.volt.top },
  line: { textAlign: "center" },
  more: { textAlign: "center" },
  wear: { marginTop: C.bodyGap },
  later: { minHeight: S.later, paddingHorizontal: space[16], alignItems: "center", justifyContent: "center" },
});
