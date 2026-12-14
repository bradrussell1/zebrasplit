// The design pack names the launch items descriptively ("yellow_cap"); production does not
// ("cap"), and a production id is never renamed, because people own those rows. Anything
// in the pack that points at a launch item goes through this table.
/** The pack's id for a launch item -> the id it has in production. */
export const LAUNCH_ID = {
  pink_beanie: "beanie", joker_hat: "joker", yellow_cap: "cap", party_hat: "party", tiara: "tiara",
  crown: "crown", viking_helmet: "viking", flat_brim_hat: "flatbrim", mohawk: "mohawk",
  blue_cap: "cap_blue", green_cap: "cap_green", purple_cap: "cap_purple", red_cap: "cap_red",
  glasses: "glasses", sunglasses: "shades", spectacles: "specs", star_shades: "stars",
  heart_shades: "hearts", ski_goggles: "goggles", gold_chain: "chain", lei: "lei", bride_sash: "sash",
  zebra_tee: "tee", scarf: "scarf", hoodie: "hoodie", flannel: "flannel", suit_and_tie: "suit",
  jersey: "jersey", skirt: "skirt", blue_jersey: "jersey_blue", green_jersey: "jersey_green",
  purple_jersey: "jersey_purple", red_jersey: "jersey_red",
};
