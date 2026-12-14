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

/**
 * recharts as host elements: every capitalized export renders as an element of that name, so
 * tests can inspect the props a chart passes (series, colors, stacking, reference lines).
 */
export const rechartsHost: Record<string, string> = new Proxy({} as Record<string, string>, {
  get: (_, name) => (typeof name === "string" && /^[A-Z]/.test(name) ? name : undefined),
});

// A minimal hooks runtime for one root component (useState, useRef, useMemo, useCallback,
// useEffect). setState re-renders synchronously. Nested components are called as plain functions,
// so only the root may use hooks; a nested component that does fails the render.
let currentHooks: { slots: any[]; index: number } | null = null;

function hookState() {
  if (!currentHooks) throw new Error("A hook ran outside the root component's render");
  return currentHooks;
}

export const reactHooks = {
  useState<T>(initial: T | (() => T)) {
    const hooks = hookState();
    const i = hooks.index++;
    if (!(i in hooks.slots)) hooks.slots[i] = { value: typeof initial === "function" ? (initial as () => T)() : initial };
    const slot = hooks.slots[i];
    const rerender = (hooks as any).rerender as () => void;
    const set = (next: T | ((previous: T) => T)) => {
      const value = typeof next === "function" ? (next as (previous: T) => T)(slot.value) : next;
      if (Object.is(value, slot.value)) return;
      slot.value = value;
      rerender();
    };
    return [slot.value, set] as const;
  },
  useRef<T>(initial: T) {
    const hooks = hookState();
    const i = hooks.index++;
    if (!(i in hooks.slots)) hooks.slots[i] = { current: initial };
    return hooks.slots[i];
  },
  useMemo<T>(factory: () => T, deps: unknown[]) {
    const hooks = hookState();
    const i = hooks.index++;
    const previous = hooks.slots[i];
    if (!previous || previous.deps.length !== deps.length || previous.deps.some((d: unknown, k: number) => !Object.is(d, deps[k]))) {
      hooks.slots[i] = { value: factory(), deps };
    }
    return hooks.slots[i].value;
  },
  useCallback<T>(callback: T, deps: unknown[]) {
    return reactHooks.useMemo(() => callback, deps);
  },
  useEffect(effect: () => void | (() => void), deps?: unknown[]) {
    const hooks = hookState();
    const i = hooks.index++;
    const previous = hooks.slots[i];
    const changed = !previous || !deps || previous.deps.length !== deps.length || previous.deps.some((d: unknown, k: number) => !Object.is(d, deps[k]));
    if (changed) {
      hooks.slots[i] = { deps: deps ?? [] };
      ((hooks as any).effects as (() => void)[]).push(() => {
        previous?.cleanup?.();
        const cleanup = effect();
        hooks.slots[i].cleanup = typeof cleanup === "function" ? cleanup : undefined;
      });
    }
  },
};

export interface Mounted {
  tree(): Node;
  findAll(predicate: (element: Element) => boolean): Element[];
  find(predicate: (element: Element) => boolean, what?: string): Element;
  text(): string;
}

/** Mounts a stateful root component; event handlers found in the tree re-render it when they set state. */
export function mount(component: (props: any) => unknown, props: Record<string, unknown>): Mounted {
  const hooks: any = { slots: [], index: 0, effects: [] };
  let tree: Node = { type: "Fragment", props: {}, children: [] };
  let rendering = false;
  let dirty = false;
  const renderOnce = () => {
    if (rendering) {
      dirty = true;
      return;
    }
    rendering = true;
    try {
      do {
        dirty = false;
        hooks.index = 0;
        currentHooks = hooks;
        let output: unknown;
        try {
          output = component(props);
        } finally {
          currentHooks = null;
        }
        const before = hooks.index;
        const nodes = renderTree(output);
        if (hooks.index !== before) throw new Error("A nested component used hooks; only the root may");
        tree = nodes.length === 1 ? nodes[0] : { type: "Fragment", props: {}, children: nodes };
      } while (dirty);
    } finally {
      rendering = false;
    }
    for (const effect of hooks.effects.splice(0)) effect();
  };
  hooks.rerender = renderOnce;
  renderOnce();
  return {
    tree: () => tree,
    findAll: (predicate) => findAll(tree, predicate),
    find(predicate, what = "element") {
      const found = findAll(tree, predicate);
      if (found.length !== 1) throw new Error(`Expected one ${what}, found ${found.length}. Showing: ${textOf(tree).slice(0, 300)}`);
      return found[0];
    },
    text: () => textOf(tree),
  };
}
