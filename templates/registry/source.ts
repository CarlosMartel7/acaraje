// Registry files are the project's own source once installed, so their templates are plain text
// written exactly as the developer will read it: explicit imports, no generator placeholders.
// Client components (anything using hooks or a browser-only chart library) start with the
// "use client" directive Next.js requires.
export function registrySource(text: string, options: { client?: boolean } = {}): () => string {
  const content = (options.client ? '"use client";\n\n' : "") + text.replace(/^\n/, "");
  return () => content;
}
