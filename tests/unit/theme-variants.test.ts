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

  it("maps the adaptive primary to black in light and white in dark", () => {
    const adaptive = theme.colors.adaptive;

    expect(theme.primaryColor).toBe("adaptive");
    expect(isVirtualColor(adaptive)).toBe(true);
    if (!isVirtualColor(adaptive)) return;
    expect(adaptive.light).toBe("black");
    expect(adaptive.dark).toBe("white");
  });
});
