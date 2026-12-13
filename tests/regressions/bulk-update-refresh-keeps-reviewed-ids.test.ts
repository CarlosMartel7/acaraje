/**
 * Regression (PR #37 audit, finding 3): a retry could pull in records from outside the original
 * review. When a filtered update lost its reply, or local midnight passed before the confirmation,
 * the panel reviewed the update again with the filter alone, so a record that started matching
 * after the first review joined the follow-up batch.
 *
 * Both automatic re-reviews stay within the first review's ids (`within`); only a new filter, which
 * the admin sets deliberately, is a new target. Runs the generated panel's own code
 * (tests/helpers/bulk-panel.ts).
 */
import { addName, button, changeFilter, cleanupBulkPanels, openBulkPanel, readyFor, setName } from "../helpers/bulk-panel";

jest.setTimeout(120000);

afterAll(() => cleanupBulkPanels());

const filters = { type: "group", combinator: "and", children: [{ field: "name", operator: "contains", value: "Employee" }] };

async function confirmFilteredReview() {
  const opened = openBulkPanel({ mode: "filter", filters });
  const { panel, preview } = opened;
  addName(panel);
  setName(panel, "X");
  void button(panel, "Review update").props.onClick();
  expect(preview.calls[0].request.target).not.toHaveProperty("within");
  preview.calls[0].resolve(readyFor("X", ["1", "2"], "filter"));
  await panel.settle();
  void button(panel, "Update 2 records").props.onClick();
  return opened;
}

test("after a lost response, the new review stays within the reviewed records until the filter changes", async () => {
  const { panel, preview, commit, reloads } = await confirmFilteredReview();
  commit.calls[0].reject(new TypeError("Failed to fetch"));
  await panel.settle();

  expect(reloads).toHaveLength(1);
  expect(preview.calls).toHaveLength(2);
  expect(preview.calls[1].request.target).toEqual({ mode: "filter", filters, within: ["1", "2"] });

  // A record matching since the first review stays out of every follow-up review...
  preview.calls[1].resolve({ status: "invalid", issues: [{ field: "name", message: "Name: try another value" }] });
  await panel.settle();
  expect(panel.text()).toContain("The update's outcome couldn't be verified");
  void button(panel, "Review update").props.onClick();
  expect(preview.calls[2].request.target.within).toEqual(["1", "2"]);
  preview.calls[2].resolve(readyFor("X", ["1", "2"], "filter"));
  await panel.settle();

  // ...until the admin deliberately starts a new target by changing the filter.
  void button(panel, "Back to edit").props.onClick();
  const wider = { type: "group", combinator: "and", children: [{ field: "name", operator: "contains", value: "E" }] };
  changeFilter(panel, wider);
  void button(panel, "Review update").props.onClick();
  expect(preview.calls[3].request.target).toEqual({ mode: "filter", filters: wider });
});

test("after midnight, the new review stays within the reviewed records", async () => {
  const { panel, preview, commit } = await confirmFilteredReview();
  commit.calls[0].resolve({ status: "date-changed", reviewed: null, today: "2026-12-13" });
  await panel.settle();

  expect(preview.calls).toHaveLength(2);
  expect(preview.calls[1].request.target).toEqual({ mode: "filter", filters, within: ["1", "2"] });
});
