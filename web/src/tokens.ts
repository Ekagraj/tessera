/** Design tokens: the one source for colors (CSS vars are set from here at startup, and the
 * contrast test checks these exact values). */
export const T = {
  bg: "#0A0C10",
  panel: "#11151C",
  raised: "#161B24",
  line: "#1F2632",
  text: "#E6E9EF",
  muted: "#8A93A3",
  strat: "#F5B841",
  bench: "#7C8DA6",
  naive: "#A78BFA",
  gain: "#3FB68B",
  loss: "#E5484D",
  // Compare view lines: Okabe-Ito colours (designed to stay distinguishable with colour-vision
  // deficiencies); Okabe blue #0072B2 is left out because dark tag text on it is < 4.5:1.
  okOrange: "#E69F00",
  okSky: "#56B4E9",
  okGreen: "#009E73",
  okPurple: "#CC79A7",
  okVermillion: "#D55E00",
  okYellow: "#F0E442",
  pale: "#C9D1DC",
} as const;

/** Max alpha for gain/loss tints behind text (contrast-checked in test/contrast.test.ts). */
export const MAX_TINT_ALPHA = 0.5;

export function applyTokens(root: HTMLElement): void {
  for (const [k, v] of Object.entries(T)) root.style.setProperty(`--${k}`, v);
}
