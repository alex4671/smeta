import { describe, expect, it } from "vitest";

import {
  DEFAULT_ESTIMATE_LIST_QUERY,
  ESTIMATE_PAGE_SIZE,
  estimateListHref,
  hasEstimateListFilters,
  parseEstimateListQuery,
} from "../../app/lib/estimates/list-query";

function parse(query: string) {
  return parseEstimateListQuery(new URLSearchParams(query));
}

describe("estimate list query parsing", () => {
  it("defaults to the active, newest-first first page", () => {
    expect(parse("")).toEqual(DEFAULT_ESTIMATE_LIST_QUERY);
    expect(DEFAULT_ESTIMATE_LIST_QUERY).toEqual({
      search: "",
      status: "all",
      scope: "active",
      from: null,
      to: null,
      sort: "newest",
      page: 1,
    });
    expect(ESTIMATE_PAGE_SIZE).toBe(20);
  });

  it("reads every supported filter", () => {
    expect(
      parse(
        "q=%D0%BA%D1%83%D1%85%D0%BD%D1%8F&status=approved&scope=all&from=2026-01-01&to=2026-12-31&sort=amount&page=3",
      ),
    ).toEqual({
      search: "кухня",
      status: "approved",
      scope: "all",
      from: "2026-01-01",
      to: "2026-12-31",
      sort: "amount",
      page: 3,
    });
  });

  it("falls back instead of throwing on unknown or malformed values", () => {
    expect(
      parse(
        "status=nope&scope=everywhere&sort=random&from=2026-02-30&to=yesterday&page=-2",
      ),
    ).toEqual(DEFAULT_ESTIMATE_LIST_QUERY);
  });

  it("treats the archive status as the archive scope", () => {
    expect(parse("status=archived&scope=active")).toMatchObject({
      status: "archived",
      scope: "archived",
    });
  });

  it("trims and bounds the search term", () => {
    expect(parse("q=%20%20%D0%BA%D1%83%D1%85%D0%BD%D1%8F%20%20").search).toBe(
      "кухня",
    );
    expect(parse("q=" + "a".repeat(500)).search).toHaveLength(100);
  });
});

describe("estimate list filter state", () => {
  it("knows when the list is unfiltered", () => {
    expect(hasEstimateListFilters(DEFAULT_ESTIMATE_LIST_QUERY)).toBe(false);
    expect(
      hasEstimateListFilters({ ...DEFAULT_ESTIMATE_LIST_QUERY, search: "к" }),
    ).toBe(true);
    expect(
      hasEstimateListFilters({
        ...DEFAULT_ESTIMATE_LIST_QUERY,
        status: "sent",
      }),
    ).toBe(true);
    expect(
      hasEstimateListFilters({ ...DEFAULT_ESTIMATE_LIST_QUERY, scope: "all" }),
    ).toBe(true);
    expect(
      hasEstimateListFilters({
        ...DEFAULT_ESTIMATE_LIST_QUERY,
        from: "2026-01-01",
      }),
    ).toBe(true);
    expect(
      hasEstimateListFilters({ ...DEFAULT_ESTIMATE_LIST_QUERY, page: 2 }),
    ).toBe(false);
  });
});

describe("estimate list links", () => {
  it("omits defaults and keeps the working filters", () => {
    expect(estimateListHref(DEFAULT_ESTIMATE_LIST_QUERY)).toBe("/estimates");

    const query = parse(
      "q=%D0%BA%D1%83%D1%85%D0%BD%D1%8F&status=sent&scope=all&from=2026-01-01&sort=amount&page=2",
    );

    expect(estimateListHref(query)).toBe(
      "/estimates?q=%D0%BA%D1%83%D1%85%D0%BD%D1%8F&status=sent&scope=all&from=2026-01-01&sort=amount&page=2",
    );
    expect(estimateListHref(query, { page: 1 })).toBe(
      "/estimates?q=%D0%BA%D1%83%D1%85%D0%BD%D1%8F&status=sent&scope=all&from=2026-01-01&sort=amount",
    );
  });
});
