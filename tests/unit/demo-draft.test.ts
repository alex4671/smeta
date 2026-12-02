import { describe, expect, it } from "vitest";

import {
  DEMO_DRAFT_VERSION,
  MAX_DEMO_ITEMS,
  MAX_DEMO_SECTIONS,
  createDemoDraft,
  parseDemoDraft,
  serializeDemoDraft,
} from "../../app/lib/demo/draft";
import { computeEstimateDocument } from "../../app/lib/estimates/totals";
import { LANDING_SAMPLE_ESTIMATE } from "../../app/lib/landing/sample-estimate";

function totalsOf(draft: ReturnType<typeof createDemoDraft>) {
  return computeEstimateDocument(
    draft.sections.map((section) => ({
      items: section.items.map((item) => ({
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
      })),
    })),
  );
}

describe("demo draft", () => {
  it("starts from the landing sample and keeps its totals", () => {
    const draft = createDemoDraft();
    const sample = LANDING_SAMPLE_ESTIMATE;
    const sampleTotal = computeEstimateDocument(
      sample.sections.map((section) => ({
        items: section.items.map((item) => ({
          quantityMilli: item.quantityMilli,
          unitPriceMinor: item.unitPriceMinor,
        })),
      })),
    ).totalMinor;

    expect(draft.version).toBe(DEMO_DRAFT_VERSION);
    expect(draft.title).toBe(sample.title);
    expect(draft.sections.length).toBe(sample.sections.length);
    expect(totalsOf(draft).totalMinor).toBe(sampleTotal);
  });

  it("round-trips through storage without losing a kopeck", () => {
    const draft = createDemoDraft();
    const restored = parseDemoDraft(serializeDemoDraft(draft));

    expect(restored).toEqual({ ok: true, draft });

    const restoredDraft = restored.ok ? restored.draft : createDemoDraft();

    expect(totalsOf(restoredDraft).totalMinor).toBe(totalsOf(draft).totalMinor);
  });

  it("rejects a payload that could not have come from the editor", () => {
    const draft = createDemoDraft();
    const negative = structuredClone(draft);

    negative.sections[0]!.items[0]!.quantityMilli = -1;

    expect(parseDemoDraft(JSON.stringify(negative)).ok).toBe(false);
    expect(parseDemoDraft("not json").ok).toBe(false);
    expect(parseDemoDraft(JSON.stringify({ ...draft, version: 99 })).ok).toBe(
      false,
    );
  });

  it("caps the number of sections and lines a hand-written payload can add", () => {
    const draft = createDemoDraft();
    const item = draft.sections[0]!.items[0]!;
    const tooManyItems = {
      ...draft,
      sections: [
        {
          ...draft.sections[0]!,
          items: Array.from({ length: MAX_DEMO_ITEMS + 1 }, () => item),
        },
      ],
    };
    const tooManySections = {
      ...draft,
      sections: Array.from(
        { length: MAX_DEMO_SECTIONS + 1 },
        () => draft.sections[0]!,
      ),
    };

    expect(parseDemoDraft(JSON.stringify(tooManyItems)).ok).toBe(false);
    expect(parseDemoDraft(JSON.stringify(tooManySections)).ok).toBe(false);
  });
});
