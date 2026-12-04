/**
 * The shape of a public content page.
 *
 * A guide is data, not JSX: an agent writes a module, a reviewer reads the
 * diff, and every page is rendered by the same component. That keeps the
 * structure, the metadata and the schema.org graph from drifting apart.
 */

export type GuideTable = {
  /** Column labels in reading order. */
  headers: readonly string[];
  /** One array per row; every row has the same number of cells as headers. */
  rows: readonly (readonly string[])[];
  caption?: string;
};

export type GuideCallout = {
  title?: string;
  text: string;
  tone?: "info" | "warning" | "success";
};

export type GuideSection = {
  heading: string;
  paragraphs?: readonly string[];
  bullets?: readonly string[];
  table?: GuideTable;
  callout?: GuideCallout;
};

export type GuideFaqEntry = {
  question: string;
  answer: string;
};

export type GuideRelated = {
  href: string;
  label: string;
  description?: string;
};

export type GuideBreadcrumb = {
  name: string;
  path: string;
};

export type Guide = {
  /** Stable identifier used by tests and the registry. */
  slug: string;
  /** Public URL path, always starting with a slash and never ending with one. */
  path: string;
  /** SEO title, at most 60 characters. */
  title: string;
  /** Search description, at most 150 characters. */
  description: string;
  /** The single H1 of the page. */
  h1: string;
  /** The answer-first paragraph under the H1. */
  lead: string;
  /** ISO calendar date, e.g. "2026-12-05". */
  publishedAt: string;
  /** ISO calendar date; never earlier than publishedAt. */
  updatedAt: string;
  author: string;
  sections: readonly GuideSection[];
  faq: readonly GuideFaqEntry[];
  related: readonly GuideRelated[];
  breadcrumbs: readonly GuideBreadcrumb[];
};

export const GUIDE_AUTHOR = "Редакция «Сметы»";
