import { Box, UnstyledButton } from "@mantine/core";
import { useSearchParams } from "react-router";

/**
 * URL-driven in-page tabs that reuse the editor's existing
 * `.estimate-tabs` / `.estimate-tab` styles (desktop: vertical list in the
 * sidebar; phone: wrapping rows). State lives in the search params:
 *
 *   const TABS = [{ key: "overview", label: "Обзор" }, { key: "start", label: "Старт" }] as const;
 *   const { tab, selectTab } = usePageTabs({ tabs: TABS, defaultTab: "overview" });
 *   <PageTabs tabs={TABS} active={tab} onSelect={selectTab} label="Разделы" />
 *
 * `usePageTabs` reads the `param` search parameter (default `tab`). Unknown
 * values (or a tab the caller filtered out) resolve to `defaultTab`, which
 * falls back to the first tab. Selecting `defaultTab` deletes the parameter
 * so the default view keeps a clean URL; other tabs set `?tab=<key>` with
 * `replace: true`.
 */
export type PageTab<Key extends string = string> = {
  key: Key;
  label: string;
};

export type UsePageTabsOptions<Key extends string = string> = {
  /** Tabs in display order; must not be empty. */
  tabs: readonly PageTab<Key>[];
  /** Search parameter that stores the active tab. Defaults to `"tab"`. */
  param?: string;
  /** Tab for a clean URL; never written to the query. Defaults to the first tab. */
  defaultTab?: Key;
};

export function usePageTabs<Key extends string>({
  tabs,
  param = "tab",
  defaultTab,
}: UsePageTabsOptions<Key>): {
  tab: Key | undefined;
  selectTab: (next: Key) => void;
} {
  const [searchParams, setSearchParams] = useSearchParams();
  const fallback = defaultTab ?? tabs[0]?.key;
  const requested = searchParams.get(param);
  const tab = tabs.find((entry) => entry.key === requested)?.key ?? fallback;

  const selectTab = (next: Key) => {
    const params = new URLSearchParams(searchParams);

    if (next === fallback) params.delete(param);
    else params.set(param, next);

    setSearchParams(params, { replace: true });
  };

  return { tab, selectTab };
}

export type PageTabsProps<Key extends string = string> = {
  tabs: readonly PageTab<Key>[];
  /** The active tab, normally from `usePageTabs`; undefined activates none. */
  active: Key | undefined;
  onSelect: (key: Key) => void;
  /** Accessible name of the tab strip. Defaults to "Разделы страницы". */
  label?: string;
};

/** The tab strip itself; pair it with `usePageTabs` above. */
export function PageTabs<Key extends string>({
  tabs,
  active,
  onSelect,
  label = "Разделы страницы",
}: PageTabsProps<Key>) {
  return (
    <Box component="nav" className="estimate-tabs" aria-label={label}>
      {tabs.map((entry) => (
        <UnstyledButton
          key={entry.key}
          className="estimate-tab"
          data-active={active === entry.key || undefined}
          aria-current={active === entry.key ? "page" : undefined}
          onClick={() => onSelect(entry.key)}
        >
          {entry.label}
        </UnstyledButton>
      ))}
    </Box>
  );
}
