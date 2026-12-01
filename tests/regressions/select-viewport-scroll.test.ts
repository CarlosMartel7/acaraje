import writeSelect from "../../templates/components/ui/select";
import writeDynamicForm from "../../templates/components/routes/crud/dynamic-form";

// Regression (issue #8, cause 2): the record form passes onViewportScroll to SelectContent so a
// relation dropdown loads its next page near the bottom, but SelectContent had no such prop. It
// was spread onto the outer Select.Content box, which is overflow-hidden and never scrolls, so the
// handler never ran (and `next build` rejected the unknown prop). It must reach Select.Viewport,
// the element that scrolls, as onScroll.
const select = writeSelect().toString();
const contentStart = select.indexOf("const SelectContent");
const selectContent = select.slice(contentStart, select.indexOf("SelectContent.displayName", contentStart));

test("SelectContent declares onViewportScroll as a typed prop", () => {
  expect(selectContent).toMatch(/onViewportScroll\?: React\.UIEventHandler<HTMLDivElement>/);
  expect(selectContent).toMatch(/\(\{ className, children, position = "popper", onViewportScroll, \.\.\.props \}, ref\)/);
});

test("the handler is attached to the scrolling Viewport, not the outer Content box", () => {
  const viewport = selectContent.slice(selectContent.indexOf("SelectPrimitive.Viewport"));
  expect(viewport.slice(0, viewport.indexOf(">"))).toContain("onScroll={onViewportScroll}");
  const content = selectContent.slice(selectContent.indexOf("<SelectPrimitive.Content"), selectContent.indexOf("SelectPrimitive.Viewport"));
  expect(content).not.toContain("onViewportScroll");
});

test("the record form still passes its scroll handler through that prop", () => {
  expect(writeDynamicForm().toString()).toContain("onViewportScroll={handleViewportScroll}");
});
