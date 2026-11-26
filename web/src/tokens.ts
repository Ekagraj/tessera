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
  // Extra line colours for the Compare view only.
  cyan: "#5AB8E6",
  pale: "#C9D1DC",
  lime: "#9BD96A",
  pink: "#E58AC8",
  orange: "#F08C4A",
  lavender: "#B9A4F5",
} as const;

/** Max alpha for gain/loss tints behind text (contrast-checked in test/contrast.test.ts). */
export const MAX_TINT_ALPHA = 0.5;

export function applyTokens(root: HTMLElement): void {
  for (const [k, v] of Object.entries(T)) root.style.setProperty(`--${k}`, v);
}
