import type { MantineColorsTuple } from "@mantine/core";

/**
 * The designer's "tide" palette, generated from
 * https://themes.mantine.dev/colors-generator/?color=0f766e&name=tide&dark=true&dark-color=2dd4bf
 * with the light color pinned to shade 8 and the dark color to shade 7, the
 * app's primaryShade for each scheme: #0f766e stays the filled light shade and
 * #2dd4bf the filled dark one. The palette is exposed as the virtual `brand`
 * color so the two schemes keep their own ramps.
 */
export const brandLight: MantineColorsTuple = [
  "oklch(0.97 0.0086 186.39)",
  "oklch(0.9126 0.0183 186.39)",
  "oklch(0.8552 0.028 186.39)",
  "oklch(0.7979 0.0376 186.39)",
  "oklch(0.7405 0.0473 186.39)",
  "oklch(0.6831 0.057 186.39)",
  "oklch(0.6257 0.0667 186.39)",
  "oklch(0.5683 0.0764 186.39)",
  "oklch(0.5109 0.0861 186.39)",
  "oklch(0.4 0.0473 186.39)",
];

export const brandDark: MantineColorsTuple = [
  "oklch(0.97 0.0133 181.91)",
  "oklch(0.9435 0.0303 181.91)",
  "oklch(0.917 0.0473 181.91)",
  "oklch(0.8905 0.0644 181.91)",
  "oklch(0.864 0.0814 181.91)",
  "oklch(0.8375 0.0984 181.91)",
  "oklch(0.811 0.1155 181.91)",
  "oklch(0.7845 0.1325 181.91)",
  "oklch(0.5923 0.1027 181.91)",
  "oklch(0.4 0.0716 181.91)",
];
