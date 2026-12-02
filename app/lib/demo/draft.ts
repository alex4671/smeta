import { z } from "zod";

import {
  ESTIMATE_ADDRESS_MAX,
  ESTIMATE_NOTE_MAX,
  ESTIMATE_NUMBER_MAX,
  ESTIMATE_PHONE_MAX,
  ESTIMATE_TEXT_MAX,
  ESTIMATE_TITLE_MAX,
  ITEM_NAME_MAX,
  ITEM_UNIT_MAX,
  SECTION_TITLE_MAX,
  formatDateInput,
  parseDateInput,
} from "../estimates/inputs";
import { lineTotalMinor } from "../estimates/totals";
import { LANDING_SAMPLE_ESTIMATE } from "../landing/sample-estimate";

/**
 * The demo's in-memory document.
 *
 * It has the same shape as a saved estimate, but it never touches the database:
 * the public editor keeps it in React state and, on a conversion action, writes
 * it to this browser's local storage as a one-time handoff. A signed-in visitor
 * posts the same payload to /demo, where the ordinary server-side estimate
 * writer validates it again and creates the rows.
 */

export const DEMO_DRAFT_VERSION = 1 as const;
export const MAX_DEMO_SECTIONS = 20;
export const MAX_DEMO_ITEMS = 200;

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

const nullableText = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .transform((value) =>
      value === null || value.trim().length === 0 ? null : value.trim(),
    );

const dateInput = z
  .string()
  .nullable()
  .refine(
    (value) => value === null || value === "" || parseDateInput(value).ok,
    "Некорректная дата.",
  )
  .transform((value) => (value === null || value === "" ? null : value));

const demoItemSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(ITEM_NAME_MAX),
  unit: z.string().min(1).max(ITEM_UNIT_MAX),
  quantityMilli: z.number().int().min(0).max(MAX_SAFE),
  unitPriceMinor: z.number().int().min(0).max(MAX_SAFE),
});

const demoSectionSchema = z.object({
  id: z.string().min(1).max(100),
  title: z.string().min(1).max(SECTION_TITLE_MAX),
  items: z.array(demoItemSchema).max(MAX_DEMO_ITEMS),
});

const demoDraftSchema = z
  .object({
    version: z.literal(DEMO_DRAFT_VERSION),
    title: z.string().min(1).max(ESTIMATE_TITLE_MAX),
    number: nullableText(ESTIMATE_NUMBER_MAX),
    documentDate: dateInput,
    validUntil: dateInput,
    clientName: nullableText(ESTIMATE_TEXT_MAX),
    clientPhone: nullableText(ESTIMATE_PHONE_MAX),
    objectName: nullableText(ESTIMATE_TEXT_MAX),
    address: nullableText(ESTIMATE_ADDRESS_MAX),
    note: nullableText(ESTIMATE_NOTE_MAX),
    sections: z.array(demoSectionSchema).max(MAX_DEMO_SECTIONS),
  })
  .superRefine((draft, context) => {
    const itemCount = draft.sections.reduce(
      (total, section) => total + section.items.length,
      0,
    );

    if (itemCount > MAX_DEMO_ITEMS) {
      context.addIssue({
        code: "custom",
        path: ["sections"],
        message: `В демо не больше ${MAX_DEMO_ITEMS} позиций.`,
      });
    }

    for (const [sectionIndex, section] of draft.sections.entries()) {
      for (const [itemIndex, item] of section.items.entries()) {
        try {
          lineTotalMinor(item.quantityMilli, item.unitPriceMinor);
        } catch {
          context.addIssue({
            code: "custom",
            path: ["sections", sectionIndex, "items", itemIndex],
            message: "Слишком большое количество или цена.",
          });
        }
      }
    }
  });

export type DemoDraftItem = z.infer<typeof demoItemSchema>;
export type DemoDraftSection = z.infer<typeof demoSectionSchema>;
export type DemoDraft = z.infer<typeof demoDraftSchema>;

export type DemoDraftParseResult =
  | { ok: true; draft: DemoDraft }
  | { ok: false; error: string };

/**
 * A fresh copy of the landing sample, with stable identifiers so React can
 * keep a row mounted while the visitor edits its numbers.
 */
export function createDemoDraft(): DemoDraft {
  const sample = LANDING_SAMPLE_ESTIMATE;

  return {
    version: DEMO_DRAFT_VERSION,
    title: sample.title,
    number: sample.number,
    documentDate: formatDateInput(sample.documentDate),
    validUntil: formatDateInput(sample.validUntil),
    clientName: sample.clientName,
    clientPhone: sample.clientPhone,
    objectName: sample.objectName,
    address: sample.address,
    note: sample.note,
    sections: sample.sections.map((section, sectionIndex) => ({
      id: `section-${sectionIndex}`,
      title: section.title,
      items: section.items.map((item, itemIndex) => ({
        id: `item-${sectionIndex}-${itemIndex}`,
        name: item.name,
        unit: item.unit,
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
      })),
    })),
  };
}

export function serializeDemoDraft(draft: DemoDraft): string {
  return JSON.stringify(draft);
}

/** Parse local storage, a hidden form field or a hand-written request. */
export function parseDemoDraft(value: unknown): DemoDraftParseResult {
  let candidate = value;

  if (typeof value === "string") {
    try {
      candidate = JSON.parse(value);
    } catch {
      return { ok: false, error: "Не удалось прочитать демо-смету." };
    }
  }

  const parsed = demoDraftSchema.safeParse(candidate);

  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Демо-смета повреждена.",
    };
  }

  return { ok: true, draft: parsed.data };
}
