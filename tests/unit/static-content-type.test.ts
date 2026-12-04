import { describe, expect, it } from "vitest";

import { staticContentType } from "../../server/app.js";

describe("static content types", () => {
  it("serves the Excel template as a spreadsheet", () => {
    expect(staticContentType("/templates/smeta-v-excel.xlsx")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
  });

  it("leaves extensions srvx already knows to srvx", () => {
    expect(staticContentType("/smeta-sample.pdf")).toBeNull();
    expect(staticContentType("/manifest.json")).toBeNull();
    expect(staticContentType("/templates/README")).toBeNull();
  });
});
