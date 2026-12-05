import {
  DEFAULT_THEME,
  isVirtualColor,
  mergeMantineTheme,
} from "@mantine/core";
import { describe, expect, it } from "vitest";

import { theme as themeOverride } from "../../app/styles/theme";

/**
 * Contract tests for the palette the app hands to Mantine. They stay true
 * whether the light/subtle variants are derived by Mantine or overridden in
 * the theme, so they do not pin the current variant colors.
 */

const theme = mergeMantineTheme(DEFAULT_THEME, themeOverride);

describe("theme colors", () => {
  it("defines ten shades for every palette", () => {
    const malformed = Object.entries(theme.colors)
      .filter(([, palette]) => palette.length !== 10)
      .map(([name]) => name);

    expect(malformed).toEqual([]);
  });

  it("maps the brand primary to its light and dark palettes", () => {
    const brand = theme.colors.brand;

    expect(theme.primaryColor).toBe("brand");
    expect(theme.primaryShade).toEqual({ light: 8, dark: 7 });
    expect(isVirtualColor(brand)).toBe(true);
    if (!isVirtualColor(brand)) return;
    expect(brand.light).toBe("brand-light");
    expect(brand.dark).toBe("brand-dark");
    expect(theme.colors["brand-light"]).toHaveLength(10);
    expect(theme.colors["brand-dark"]).toHaveLength(10);
  });
});
