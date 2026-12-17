import fs from "fs";
import path from "path";
import { transformSync } from "@swc/core";

import { loadGeneratedModule } from "./generated-module";

// Runs a generated React component without React or a DOM, for tests of its behaviour: the
// component's own code (its state, effects and event handlers) runs against a minimal hooks
// runtime, and its output is a plain element tree the test reads and acts on through props
// (`onClick`, `onChange`, `onValueChange`, ...). Imports the test doesn't stub load from the
// generated app like loadGeneratedModule does; UI primitives are best stubbed with their names
// (see `hostElements`), so they stay in the tree as elements.
//
// Only the root component may use hooks: local function components are rendered by calling them,
// and one that calls a hook fails the render. setState re-renders synchronously, like React's
// updates outside a batch; effects run after each render whose dependencies changed.

export interface Element {
  type: string;
  props: Record<string, any>;
  children: Node[];
}
export type Node = Element | string;

interface Hooks {
  slots: any[];
  index: number;
}

let current: Hooks | null = null;

function hook(): Hooks {
  if (!current) throw new Error("A hook ran outside the root component's render");
  return current;
}

const depsChanged = (previous: unknown[] | undefined, next: unknown[] | undefined) =>
  !previous || !next || previous.length !== next.length || previous.some((value, i) => !Object.is(value, next[i]));

function reactStub(rerender: () => void, pendingEffects: (() => void)[]) {
  return {
    useState<T>(initial: T | (() => T)) {
      const h = hook();
      const i = h.index++;
      if (!(i in h.slots)) h.slots[i] = typeof initial === "function" ? (initial as () => T)() : initial;
      const slots = h.slots;
      const set = (next: T | ((previous: T) => T)) => {
        const value = typeof next === "function" ? (next as (previous: T) => T)(slots[i]) : next;
        if (Object.is(value, slots[i])) return;
        slots[i] = value;
        rerender();
      };
      return [slots[i], set] as const;
    },
    useRef<T>(initial: T) {
      const h = hook();
      const i = h.index++;
      if (!(i in h.slots)) h.slots[i] = { current: initial };
      return h.slots[i];
    },
    useMemo<T>(compute: () => T, deps: unknown[]) {
      const h = hook();
      const i = h.index++;
      const slot = h.slots[i];
      if (!slot || depsChanged(slot.deps, deps)) h.slots[i] = { value: compute(), deps };
      return h.slots[i].value;
    },
    useEffect(effect: () => void, deps?: unknown[]) {
      const h = hook();
      const i = h.index++;
      const slot = h.slots[i];
      if (!slot || depsChanged(slot.deps, deps)) {
        h.slots[i] = { deps };
        pendingEffects.push(effect);
      }
    },
  };
}

/** A module's file, relative to the app, as an import names it (without its extension). */
function moduleFile(appDir: string, base: string): string {
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), base]) {
    if (fs.existsSync(path.join(appDir, candidate))) return candidate;
  }
  throw new Error(`Generated module not found: ${base}`);
}

/** Plain stubs for UI primitives: each name stays in the tree as an element of that type. */
export function hostElements(...names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, name]));
}

/** Every export of a module (an icon set, say) as a host element of its own name. */
export const anyHostElement = new Proxy({}, { get: (_target, name) => (typeof name === "string" ? name : undefined) });

export interface Rendered {
  /** The current tree. */
  root(): Node | null;
  /** Every element matching `predicate`, in tree order. */
  findAll(predicate: (element: Element) => boolean): Element[];
  /** The one element matching `predicate`; fails when there is none or several. */
  find(predicate: (element: Element) => boolean, what?: string): Element;
  /** The text an element shows (its descendants' strings, joined). */
  text(node?: Node | null): string;
  /** Lets pending promises (mocked responses, awaited handlers) settle. */
  settle(): Promise<void>;
}

/**
 * Renders `file`'s default export (a component of the generated app in `appDir`) with `props`.
 * `stubs` replace modules by id, as in loadGeneratedModule.
 */
export function renderComponent(appDir: string, file: string, props: Record<string, unknown>, stubs: Record<string, unknown>): Rendered {
  const hooks: Hooks = { slots: [], index: 0 };
  const pendingEffects: (() => void)[] = [];
  let tree: Node | null = null;
  let rendering = false;
  let dirty = false;

  const jsx = (type: any, rawProps: Record<string, any>) => ({ $element: true, type, props: rawProps ?? {} });
  const runtime = { jsx, jsxs: jsx, Fragment: "Fragment" };

  const resolve = (value: any): Node[] => {
    if (value === null || value === undefined || value === false || value === true) return [];
    if (Array.isArray(value)) return value.flatMap(resolve);
    if (typeof value === "string" || typeof value === "number") return [String(value)];
    if (!value.$element) throw new Error(`Can't render ${String(value)}`);
    const { children, ...props } = value.props;
    if (typeof value.type === "function") {
      // A local component: rendered by calling it, without hooks of its own.
      const slots = hooks.index;
      const element = value.type({ ...value.props });
      if (hooks.index !== slots) throw new Error(`${value.type.name} uses hooks; only the root component may`);
      return resolve(element);
    }
    if (value.type === "Fragment") return resolve(children);
    return [{ type: value.type, props, children: resolve(children) }];
  };

  let component: (props: Record<string, unknown>) => unknown = () => null;
  const render = () => {
    if (rendering) {
      dirty = true;
      return;
    }
    rendering = true;
    try {
      do {
        dirty = false;
        hooks.index = 0;
        current = hooks;
        let output: unknown;
        try {
          output = component(props);
        } finally {
          current = null;
        }
        const nodes = resolve(output);
        tree = nodes.length === 0 ? null : nodes.length === 1 ? nodes[0] : { type: "Fragment", props: {}, children: nodes };
      } while (dirty);
    } finally {
      rendering = false;
    }
    for (const effect of pendingEffects.splice(0)) effect();
  };

  const react = reactStub(render, pendingEffects);
  const { code } = transformSync(fs.readFileSync(path.join(appDir, file), "utf-8"), {
    filename: file,
    jsc: { parser: { syntax: "typescript", tsx: true }, target: "es2022", transform: { react: { runtime: "automatic" } } },
    module: { type: "commonjs" },
  });
  const allStubs: Record<string, unknown> = { react, "react/jsx-runtime": runtime, ...stubs };
  const requireFor = (id: string) => {
    if (Object.prototype.hasOwnProperty.call(allStubs, id)) return allStubs[id];
    // Imported components render through the same runtime as the root one.
    if (id.startsWith("@/")) return loadGeneratedModule(appDir, moduleFile(appDir, id.slice(2)), allStubs, { jsx: "automatic" });
    if (id.startsWith(".")) return loadGeneratedModule(appDir, moduleFile(appDir, path.join(path.dirname(file), id)), allStubs, { jsx: "automatic" });
    return require(id);
  };
  const mod = { exports: {} as any };
  new Function("require", "module", "exports", code)(requireFor, mod, mod.exports);
  component = mod.exports.default;
  render();

  const all = (node: Node | null, predicate: (element: Element) => boolean, found: Element[] = []): Element[] => {
    if (!node || typeof node === "string") return found;
    if (predicate(node)) found.push(node);
    for (const child of node.children) all(child, predicate, found);
    return found;
  };
  const text = (node: Node | null | undefined): string =>
    !node ? "" : typeof node === "string" ? node : node.children.map(text).join("");

  return {
    root: () => tree,
    findAll: (predicate) => all(tree, predicate),
    find(predicate, what = "element") {
      const found = all(tree, predicate);
      if (found.length !== 1) throw new Error(`Expected one ${what}, found ${found.length}. Showing: ${text(tree).slice(0, 400)}`);
      return found[0];
    },
    text: (node = tree) => text(node).replace(/\s+/g, " ").trim(),
    settle: async () => {
      for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

/** A promise the test resolves when it chooses: a delayed server response. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
