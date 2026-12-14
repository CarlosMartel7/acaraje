import fs from "fs";
import path from "path";
import { transformSync } from "@swc/core";

import type { Element, Node } from "./component-harness";

// Renders Registry components (hook-free function components exported by name) without React or
// a DOM: their own code runs, and the output is a plain element tree. Modules named in `stubs`
// (recharts, the panel's UI primitives, icons) are replaced; a stubbed component stays in the
// tree as an element of the stub's name, with the props it was given.

const jsx = (type: unknown, props: Record<string, unknown>) => ({ $element: true, type, props: props ?? {} });
const runtime = { jsx, jsxs: jsx, Fragment: "Fragment" };

export function loadRegistryModule(appDir: string, file: string, stubs: Record<string, unknown>): any {
  const cache = new Map<string, { exports: any }>();
  const resolveFile = (base: string) => {
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    throw new Error(`Module not found: ${base}`);
  };
  const load = (filePath: string): any => {
    const cached = cache.get(filePath);
    if (cached) return cached.exports;
    const { code } = transformSync(fs.readFileSync(filePath, "utf-8"), {
      filename: filePath,
      jsc: {
        parser: { syntax: "typescript", tsx: filePath.endsWith(".tsx") },
        target: "es2022",
        transform: { react: { runtime: "automatic" } },
      },
      module: { type: "commonjs" },
    });
    const mod = { exports: {} as any };
    cache.set(filePath, mod);
    const localRequire = (id: string) => {
      if (id === "react/jsx-runtime") return runtime;
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      if (id.startsWith("@/")) return load(resolveFile(path.join(appDir, id.slice(2))));
      if (id.startsWith(".")) return load(resolveFile(path.resolve(path.dirname(filePath), id)));
      return require(id);
    };
    new Function("require", "module", "exports", code)(localRequire, mod, mod.exports);
    return mod.exports;
  };
  return load(path.join(appDir, file));
}

/** Renders an element tree, calling function components and keeping string-typed elements. */
export function renderTree(element: unknown): Node[] {
  if (element === null || element === undefined || element === false || element === true) return [];
  if (Array.isArray(element)) return element.flatMap(renderTree);
  if (typeof element === "string" || typeof element === "number") return [String(element)];
  const value = element as { $element?: boolean; type: unknown; props: Record<string, any> };
  if (!value.$element) throw new Error(`Can't render ${String(element)}`);
  const { children, ...props } = value.props;
  if (typeof value.type === "function") return renderTree((value.type as (p: unknown) => unknown)({ ...value.props }));
  if (value.type === "Fragment") return renderTree(children);
  return [{ type: String(value.type), props, children: renderTree(children) }];
}

export function render(component: (props: any) => unknown, props: Record<string, unknown>): Node {
  const nodes = renderTree(jsx(component, props));
  return nodes.length === 1 ? nodes[0] : { type: "Fragment", props: {}, children: nodes };
}

export function findAll(node: Node, predicate: (element: Element) => boolean, found: Element[] = []): Element[] {
  if (typeof node === "string") return found;
  if (predicate(node)) found.push(node);
  node.children.forEach((child) => findAll(child, predicate, found));
  return found;
}

export function textOf(node: Node | undefined): string {
  if (!node) return "";
  const raw = (n: Node): string => (typeof n === "string" ? n : n.children.map(raw).join(""));
  return raw(node).replace(/\s+/g, " ").trim();
}

/** Each named export as a host element of its own name: stubs a component library. */
export function hostModule(...names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, name]));
}
