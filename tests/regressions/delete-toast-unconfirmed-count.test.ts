import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../../src/steps/generate-components";
import { loadGeneratedModule } from "../helpers/generated-module";

// PR #24 audit, finding 3: when a bulk delete's response carried no `deleted` count (a customized
// or older endpoint), the toast reported the number selected ("5 records deleted") or claimed
// every record was deleted ("All User records deleted"), a count the server never confirmed. It
// must acknowledge completion without a number, and keep reporting confirmed partial results.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-regression-delete-toast-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
generateComponents("Acaraje", "rest", dir);

const { deleteOutcome } = loadGeneratedModule(dir, "components/routes/crud/[model]/delete-outcome.ts");

describe("a response without a count", () => {
  test.each([
    ["delete selected", 5, { success: true }],
    ["delete selected, empty body", 5, undefined],
    ["delete all", null, { success: true }],
    ["delete all, non-numeric count", null, { success: true, deleted: "12" }],
  ])("%s acknowledges completion without a number", (_case, requested, result) => {
    const outcome = deleteOutcome(requested, result);

    expect(outcome).toBe("Delete finished");
  });
});

describe("a response with a confirmed count", () => {
  test("reports the confirmed count", () => {
    expect(deleteOutcome(5, { success: true, deleted: 5 })).toBe("5 records deleted");
    expect(deleteOutcome(null, { success: true, deleted: 12 })).toBe("12 records deleted");
    expect(deleteOutcome(null, { success: true, deleted: 1 })).toBe("1 record deleted");
  });

  test("fewer than requested is an Alert with both numbers", () => {
    expect(deleteOutcome(5, { success: true, deleted: 3 })).toEqual({
      kind: "alert",
      title: "Deleted 3 of 5 records",
      description: "The other 2 no longer existed.",
    });
    expect(deleteOutcome(2, { success: true, deleted: 1 })).toEqual({
      kind: "alert",
      title: "Deleted 1 of 2 records",
      description: "The other one no longer existed.",
    });
  });
});

test("a single delete that succeeded is confirmed by the request itself", () => {
  expect(deleteOutcome(1, { success: true })).toBe("Record deleted");
});
