import { registrySource } from "../registry/source";

// Every route of a Whiteboard instance (the editor and each exported preview page) sits under
// this layout, so the development-only rule holds at the route boundary: a production build
// answers 404 for all of them. Signing in is still enforced by the panel's proxy.ts.
export const writeWhiteboardLayout = registrySource(`
import type { ReactNode } from "react";
import { notFound } from "next/navigation";

// A Whiteboard is a development tool: it never runs in production. Delete this folder once its
// exported pages have been turned into project-owned dashboards.
export default function WhiteboardLayout({ children }: { children: ReactNode }) {
  if (process.env.NODE_ENV !== "development" || (process.env.ACARAJE_DEV_TOOLS ?? "true") !== "true") notFound();
  return <>{children}</>;
}
`);

export default writeWhiteboardLayout;
