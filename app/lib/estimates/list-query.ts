import {
  ESTIMATE_STATUSES,
  estimateStatusLabel,
  isEstimateStatus,
  type EstimateStatus,
} from "./status";

/**
 * The URL contract of the estimate list: every filter is server-side, so the
 * same parser feeds the loader, the query builder and the pagination links.
 * Unknown or malformed values fall back to the defaults instead of throwing,
 * because a hand-edited URL should still render a usable page.
 */

export const ESTIMATE_PAGE_SIZE = 20;

const MAX_SEARCH_LENGTH = 100;
const MAX_PAGE = 10_000;

export const ESTIMATE_LIST_SCOPES = ["active", "archived", "all"] as const;
export type EstimateListScope = (typeof ESTIMATE_LIST_SCOPES)[number];

export const ESTIMATE_LIST_SORTS = [
  "newest",
  "oldest",
  "amount",
  "status",
] as const;
export type EstimateListSort = (typeof ESTIMATE_LIST_SORTS)[number];

export type EstimateListQuery = {
  search: string;
  status: EstimateStatus | "all";
  /** `active` hides archived rows, `archived` shows only them. */
  scope: EstimateListScope;
  /** Inclusive YYYY-MM-DD bound on the creation date. */
  from: string | null;
  /** Inclusive YYYY-MM-DD bound on the creation date. */
  to: string | null;
  sort: EstimateListSort;
  page: number;
};

export const DEFAULT_ESTIMATE_LIST_QUERY: EstimateListQuery = {
  search: "",
  status: "all",
  scope: "active",
  from: null,
  to: null,
  sort: "newest",
  page: 1,
};

export const ESTIMATE_SCOPE_LABELS: Record<EstimateListScope, string> = {
  active: "Без архива",
  archived: "Только архив",
  all: "Все сметы",
};

export const ESTIMATE_SORT_LABELS: Record<EstimateListSort, string> = {
  newest: "Сначала новые",
  oldest: "Сначала старые",
  amount: "По сумме",
  status: "По статусу",
};

/** The status select offers the live phases; the archive has its own scope. */
export const ESTIMATE_STATUS_FILTERS = ESTIMATE_STATUSES.filter(
  (status) => status !== "archived",
);

export function estimateStatusFilterOptions(): {
  value: EstimateStatus | "all";
  label: string;
}[] {
  return [
    { value: "all", label: "Все статусы" },
    ...ESTIMATE_STATUS_FILTERS.map((status) => ({
      value: status,
      label: estimateStatusLabel(status),
    })),
  ];
}

function isScope(value: unknown): value is EstimateListScope {
  return (
    typeof value === "string" &&
    (ESTIMATE_LIST_SCOPES as readonly string[]).includes(value)
  );
}

function isSort(value: unknown): value is EstimateListSort {
  return (
    typeof value === "string" &&
    (ESTIMATE_LIST_SORTS as readonly string[]).includes(value)
  );
}

/**
 * A calendar date, not a timestamp: the list compares whole days, and a value
 * such as 2026-02-30 is not a date even though it matches the shape.
 */
export function parseDateOnly(value: string | null): string | null {
  if (value === null) return null;

  const trimmed = value.trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;

  const parsed = new Date(trimmed + "T00:00:00.000Z");

  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.toISOString().slice(0, 10) !== trimmed) return null;

  return trimmed;
}

export function parseEstimateListQuery(
  params: URLSearchParams,
): EstimateListQuery {
  const search = (params.get("q") ?? "").trim().slice(0, MAX_SEARCH_LENGTH);
  const rawStatus = params.get("status") ?? "all";
  const status: EstimateStatus | "all" =
    rawStatus === "all" || isEstimateStatus(rawStatus) ? rawStatus : "all";
  const rawScope = params.get("scope");
  let scope: EstimateListScope = isScope(rawScope) ? rawScope : "active";

  // An explicit archive status cannot be combined with a live-only scope:
  // asking for archived rows means the archive scope.
  if (status === "archived") scope = "archived";

  const rawSort = params.get("sort");
  const sort: EstimateListSort = isSort(rawSort) ? rawSort : "newest";
  const rawPage = Number(params.get("page") ?? "1");
  const page =
    Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= MAX_PAGE
      ? rawPage
      : 1;

  return {
    search,
    status,
    scope,
    from: parseDateOnly(params.get("from")),
    to: parseDateOnly(params.get("to")),
    sort,
    page,
  };
}

export function hasEstimateListFilters(query: EstimateListQuery): boolean {
  return (
    query.search.length > 0 ||
    query.status !== "all" ||
    query.scope !== "active" ||
    query.from !== null ||
    query.to !== null
  );
}

/** The list URL for the current filters, with optional overrides. */
export function estimateListHref(
  query: EstimateListQuery,
  overrides: Partial<EstimateListQuery> = {},
): string {
  const merged = { ...query, ...overrides };
  const params = new URLSearchParams();

  if (merged.search.length > 0) params.set("q", merged.search);
  if (merged.status !== "all") params.set("status", merged.status);
  if (merged.scope !== "active") params.set("scope", merged.scope);
  if (merged.from !== null) params.set("from", merged.from);
  if (merged.to !== null) params.set("to", merged.to);
  if (merged.sort !== "newest") params.set("sort", merged.sort);
  if (merged.page > 1) params.set("page", String(merged.page));

  const search = params.toString();

  return search.length === 0 ? "/estimates" : "/estimates?" + search;
}
