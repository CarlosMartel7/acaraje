// The instance's identifier, generated with it. Export to Project reads it back from the folder
// the developer picks, so a page is only ever written into this instance, never into another
// project's Whiteboard folder of the same name.
export function writeWhiteboardInstance(id: string): () => string {
  const content = `// This Whiteboard instance's identifier, generated with it. Export to Project checks that the
// folder you pick holds this same value before writing a page there.
export const WHITEBOARD_ID = "${id}";
`;
  return () => content;
}

