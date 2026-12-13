/**
 * Regression (PR #37 audit, finding 2): Confirm could save a value other than the one the review
 * showed. While a slow preview loaded, the form stayed editable; when the review arrived, Confirm
 * built its request from the form as it was then, so a review of "A" confirmed "B".
 *
 * A review answers one request, and Confirm sends that request. A review that arrives after its
 * draft changed is discarded instead of shown. Runs the generated panel's own code with a delayed
 * preview response (tests/helpers/component-harness.ts).
 */
import { addName, button, buttons, cleanupBulkPanels, openBulkPanel, readyFor, setName } from "../helpers/bulk-panel";

jest.setTimeout(120000);

afterAll(() => cleanupBulkPanels());

test("a review that arrives after its draft changed is discarded, and Confirm sends the reviewed request", async () => {
  const { panel, preview, commit } = openBulkPanel();
  addName(panel);
  setName(panel, "A");
  void button(panel, "Review update").props.onClick();
  expect(preview.calls.map((call) => call.request.changes)).toEqual([[{ field: "name", action: "set", value: "A" }]]);

  // The admin edits the value while the review loads; the review of "A" then arrives.
  setName(panel, "B");
  preview.calls[0].resolve(readyFor("A"));
  await panel.settle();
  expect(buttons(panel, "Update 2 records")).toEqual([]);
  expect(panel.text()).toContain("The update changed while its review was loading, so that review was discarded. Review it again.");

  // Reviewing again reviews "B", and Confirm sends exactly that reviewed request.
  void button(panel, "Review update").props.onClick();
  expect(preview.calls[1].request.changes).toEqual([{ field: "name", action: "set", value: "B" }]);
  preview.calls[1].resolve(readyFor("B"));
  await panel.settle();
  void button(panel, "Update 2 records").props.onClick();
  const { reviewed, ...sent } = commit.calls[0].request;
  expect(sent).toEqual(preview.calls[1].request);
  expect(reviewed.ids).toEqual(["1", "2"]);
});
