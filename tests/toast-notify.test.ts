/**
 * The panel's notification rules (lib/notify.ts), run as generated against a stand-in for Base UI's
 * toast manager: delayed Loading, in-place results, durations, the three-toast limit and its
 * eviction order, and the optional action with its expiry. The stand-in keeps what the manager
 * holds and, like Base UI, calls a toast's onClose when it closes; rendering is Base UI's own.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { Toast as BaseToast } from "@base-ui/react/toast";

import writeNotify from "../templates/lib/notify";
import { loadGeneratedModule } from "./helpers/generated-module";

type Toast = {
  id: string;
  title?: string;
  description?: string;
  type?: string;
  priority?: string;
  timeout?: number;
  actionProps?: { children?: string; onClick?: () => void };
  onClose?: () => void;
};

function fakeManager(changed: (toasts: Toast[]) => void) {
  const toasts = new Map<string, Toast>();
  return {
    toasts,
    add(options: Toast) {
      toasts.set(options.id, { ...options });
      changed([...toasts.values()]);
      return options.id;
    },
    update(id: string, updates: Partial<Toast>) {
      const toast = toasts.get(id);
      if (toast) Object.assign(toast, updates);
      changed([...toasts.values()]);
    },
    close(id: string) {
      const toast = toasts.get(id);
      if (!toast) return;
      toasts.delete(id);
      toast.onClose?.();
      changed([...toasts.values()]);
    },
  };
}

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-notify-"));
fs.mkdirSync(path.join(appDir, "lib"));
fs.writeFileSync(path.join(appDir, "lib", "notify.ts"), writeNotify().toString());
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));

// A fresh module (and so a fresh manager and registry) per test.
function load() {
  const manager = fakeManager((toasts) => mod.notify.syncActionVisibility(toasts));
  const mod = loadGeneratedModule(appDir, "lib/notify.ts", {
    "@base-ui/react/toast": { Toast: { createToastManager: () => manager } },
  });
  const shown = () => [...manager.toasts.values()];
  return { notify: mod.notify, manager, shown, mod };
}

const settleAfter = <T>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
const failAfter = (ms: number) => new Promise((_, reject) => setTimeout(() => reject(new Error("boom")), ms));

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("track", () => {
  test("a quick action shows only its result", async () => {
    const { notify, shown } = load();

    const done = notify.track(settleAfter(100, 3), { loading: "Saving…", success: "Saved", error: "Failed" });
    await jest.advanceTimersByTimeAsync(100);

    await expect(done).resolves.toBe(3);
    expect(shown()).toEqual([expect.objectContaining({ title: "Saved", type: "success" })]);
  });

  test("a slow action shows Loading after about 300 ms, then its result in the same toast", async () => {
    const { notify, shown } = load();

    const done = notify.track(settleAfter(1000, 2), { loading: "Saving…", success: (n: number) => `Saved ${n}`, error: "Failed" });
    await jest.advanceTimersByTimeAsync(299);
    expect(shown()).toEqual([]);

    await jest.advanceTimersByTimeAsync(1);
    expect(shown()).toEqual([expect.objectContaining({ title: "Saving…", type: "loading" })]);
    const [loading] = shown();

    await jest.advanceTimersByTimeAsync(700);
    await done;
    expect(shown()).toEqual([expect.objectContaining({ id: loading.id, title: "Saved 2", type: "success", timeout: 4000 })]);
  });

  test("a failure becomes an Error and rejects like the action", async () => {
    const { notify, shown } = load();

    const done = notify.track(failAfter(500), { loading: "Saving…", success: "Saved", error: (err: Error) => `Failed: ${err.message}` });
    const settled = expect(done).rejects.toThrow("boom");
    await jest.advanceTimersByTimeAsync(500);
    await settled;

    expect(shown()).toEqual([expect.objectContaining({ title: "Failed: boom", type: "error", priority: "high", timeout: 8000 })]);
  });

  test("a resolved partial result can settle as an Alert", async () => {
    const { notify, shown } = load();

    const done = notify.track(settleAfter(10, 3), { loading: "…", success: (n: number) => ({ kind: "alert", title: `Deleted ${n} of 5` }), error: "x" });
    await jest.advanceTimersByTimeAsync(10);
    await done;

    expect(shown()).toEqual([expect.objectContaining({ title: "Deleted 3 of 5", type: "alert", timeout: 8000 })]);
  });

  test("error: null closes Loading without an Error toast, for failures the screen shows inline", async () => {
    const { notify, shown } = load();

    const done = notify.track(failAfter(500), { loading: "Saving…", success: "Saved", error: null });
    const settled = expect(done).rejects.toThrow("boom");
    await jest.advanceTimersByTimeAsync(400);
    expect(shown()).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(100);
    await settled;

    expect(shown()).toEqual([]);
  });

  test("a result whose Loading toast was dismissed gets a toast of its own", async () => {
    const { notify, manager, shown } = load();

    const done = notify.track(settleAfter(1000, 1), { loading: "Uploading…", success: "Uploaded", error: "x" });
    await jest.advanceTimersByTimeAsync(300);
    manager.close(shown()[0].id);
    await jest.advanceTimersByTimeAsync(700);
    await done;

    expect(shown()).toEqual([expect.objectContaining({ title: "Uploaded", type: "success" })]);
  });
});

describe("statuses", () => {
  test("Success lasts about four seconds; Alert and Error about eight and announce urgently", () => {
    const { notify, shown } = load();

    notify.success("Copied");
    notify.alert({ title: "Partly done", description: "2 failed" });
    notify.error("Couldn't sign out");

    expect(shown()).toEqual([
      expect.objectContaining({ title: "Copied", type: "success", timeout: 4000, priority: "low" }),
      expect.objectContaining({ title: "Partly done", description: "2 failed", type: "alert", timeout: 8000, priority: "high" }),
      expect.objectContaining({ title: "Couldn't sign out", type: "error", timeout: 8000, priority: "high" }),
    ]);
  });
});

describe("three-toast limit", () => {
  test("a new toast evicts the oldest plain success first", () => {
    const { notify, shown } = load();

    notify.success("first");
    notify.error("failure");
    notify.success("second");
    notify.success("third");

    expect(shown().map((t) => t.title)).toEqual(["failure", "second", "third"]);
  });

  test("pending actions, failures and available actions stay; overflow is left to wait", async () => {
    const { notify, shown } = load();

    const pending = notify.track(settleAfter(10_000, 0), { loading: "Seeding…", success: "Seeded", error: "x" });
    await jest.advanceTimersByTimeAsync(300);
    notify.error("failure");
    notify.success({ title: "Deleted", action: { label: "Undo", onClick: () => {} } });
    notify.success("copied");
    notify.alert("partial");

    // The plain success went; the four left exceed the limit, and Base UI keeps the oldest hidden
    // until a slot frees up.
    expect(shown().map((t) => t.title)).toEqual(["Seeding…", "failure", "Deleted", "partial"]);

    await jest.advanceTimersByTimeAsync(10_000);
    await pending;
  });

  test("a closed toast frees its slot", () => {
    const { notify, shown } = load();

    const first = notify.success("first");
    notify.success("second");
    notify.close(first);
    notify.success("third");
    notify.success("fourth");

    expect(shown().map((t) => t.title)).toEqual(["second", "third", "fourth"]);
  });
});

describe("action", () => {
  test("a sample action runs its callback once and closes the toast", () => {
    const { notify, shown } = load();
    const callback = jest.fn();

    notify.success({ title: "Record deleted", action: { label: "Undo", onClick: callback } });
    const [toast] = shown();
    expect(toast.actionProps?.children).toBe("Undo");

    toast.actionProps!.onClick!();

    expect(callback).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual([]);
  });

  test("an expired action is removed, even from a toast still waiting, and a late click does nothing", async () => {
    const { notify, shown } = load();
    const callback = jest.fn();

    notify.success({ title: "Record deleted", action: { label: "Undo", onClick: callback, expiresAt: Date.now() + 5000 } });
    const [toast] = shown();
    const click = toast.actionProps!.onClick!;
    // The toast stays at least as long as its action.
    expect(toast.timeout).toBe(5000);

    await jest.advanceTimersByTimeAsync(5000);

    expect(toast.actionProps).toBeUndefined();
    click();
    expect(callback).not.toHaveBeenCalled();
  });

  test("an action already past its expiry is never offered", () => {
    const { notify, shown } = load();

    notify.success({ title: "Record deleted", action: { label: "Undo", onClick: () => {}, expiresAt: Date.now() - 1 } });

    expect(shown()[0].actionProps).toBeUndefined();
  });

  test("an offered window counts down only while the stack isn't paused, and resumes where it stopped", async () => {
    const { notify, shown } = load();
    const callback = jest.fn();

    notify.success({ title: "Record deleted", action: { label: "Undo", onClick: callback, offerMs: 5000, expiresAt: Date.now() + 58_000 } });
    const [toast] = shown();
    // Base UI's normal timeout is disabled while notify owns the offer window.
    expect(toast.timeout).toBe(0);

    await jest.advanceTimersByTimeAsync(3000);
    notify.pauseActions("pointer", true);
    await jest.advanceTimersByTimeAsync(20_000);
    // Past the original deadline: still offered while the pointer is on the toasts.
    expect(toast.actionProps).toBeDefined();

    notify.pauseActions("pointer", false);
    await jest.advanceTimersByTimeAsync(1999);
    expect(toast.actionProps).toBeDefined();
    await jest.advanceTimersByTimeAsync(1);
    expect(toast.actionProps).toBeUndefined();
  });

  test("the stack stays paused while focus is inside it, even after the pointer leaves", async () => {
    const { notify, shown } = load();

    notify.success({ title: "Record deleted", action: { label: "Undo", onClick: () => {}, offerMs: 1000 } });
    notify.pauseActions("focus", true);
    notify.pauseActions("pointer", true);
    notify.pauseActions("pointer", false);
    await jest.advanceTimersByTimeAsync(5000);
    expect(shown()[0].actionProps).toBeDefined();

    notify.pauseActions("focus", false);
    await jest.advanceTimersByTimeAsync(1000);
    expect(shown()[0].actionProps).toBeUndefined();
  });

  test("a paused action still ends at its hard expiry, and a click after it does nothing", async () => {
    const { notify, shown } = load();
    const callback = jest.fn();

    notify.success({ title: "Record deleted", action: { label: "Undo", onClick: callback, offerMs: 5000, expiresAt: Date.now() + 10_000 } });
    const click = shown()[0].actionProps!.onClick!;
    notify.pauseActions("pointer", true);
    await jest.advanceTimersByTimeAsync(10_000);

    expect(shown()[0].actionProps).toBeUndefined();
    click();
    expect(callback).not.toHaveBeenCalled();
    notify.pauseActions("pointer", false);
  });

  test("once its action expires, a success counts as plain again and can be evicted", async () => {
    const { notify, shown } = load();

    notify.success({ title: "Deleted", action: { label: "Undo", onClick: () => {}, expiresAt: Date.now() + 1000 } });
    notify.error("e1");
    notify.error("e2");
    await jest.advanceTimersByTimeAsync(1000);
    notify.error("e3");

    expect(shown().map((t) => t.title)).toEqual(["e1", "e2", "e3"]);
  });

  test("an action expiring while the stack is full yields its slot without another toast", async () => {
    const { notify, shown } = load();
    notify.error("Earlier error");
    notify.error("Another error");
    notify.error("Third error");
    notify.success({ title: "Deleted", action: { label: "Undo", onClick: () => {}, expiresAt: Date.now() + 1000 } });
    await jest.advanceTimersByTimeAsync(1000);
    expect(shown().map((toast) => toast.title)).toEqual(["Earlier error", "Another error", "Third error"]);
  });
});

test("a Loading toast settling to a plain success yields its slot", async () => {
  const { notify, shown } = load();
  notify.error("Earlier error");
  notify.error("Another error");
  notify.error("Third error");
  const work = notify.track(settleAfter(500, null), { loading: "Loading", success: "Saved", error: "Failed" });
  await jest.advanceTimersByTimeAsync(300);
  expect(shown()).toHaveLength(4);
  await jest.advanceTimersByTimeAsync(200);
  await work;
  expect(shown().map((toast) => toast.title)).toEqual(["Earlier error", "Another error", "Third error"]);
});

test("the real Base UI store preserves the visible Undo time when a toast is pushed out of the stack", async () => {
  // ToastStore owns the same visibility and timeout behavior that Toast.Provider uses.
  const { ToastStore } = require(path.join(path.dirname(require.resolve("@base-ui/react/toast")), "store.js"));
  const store = new ToastStore({ toasts: [], limit: 3, timeout: 4000, isWindowFocused: true, viewport: null });
  const { notify, toastManager } = loadGeneratedModule(appDir, "lib/notify.ts", { "@base-ui/react/toast": { Toast: BaseToast } });
  const unsubscribeManager = toastManager[" subscribe"]((event: { action: string; options: any }) => {
    if (event.action === "add") store.addToast(event.options);
    if (event.action === "update") store.updateToast(event.options.id, event.options.updates);
    if (event.action === "close") store.closeToast(event.options.id);
  });
  const unsubscribeStore = store.subscribe(() => notify.syncActionVisibility(store.state.toasts));
  let undoId: string;
  const active = () => store.state.toasts.find((item: Toast) => item.id === undoId);
  const document = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: null } });
  try {
    const undo = { label: "Undo", onClick: jest.fn(), offerMs: 5000, expiresAt: Date.now() + 60_000 };
    undoId = notify.success({ title: "Deleted", action: undo });
    await jest.advanceTimersByTimeAsync(1000);
    notify.error("First");
    notify.error("Second");
    const newest = notify.error("Third");
    expect(active()).toMatchObject({ limited: true });
    await jest.advanceTimersByTimeAsync(6000);
    expect(active()).toMatchObject({ limited: true, actionProps: { children: "Undo" } });
    notify.close(newest);
    expect(active()).toMatchObject({ limited: false });
    await jest.advanceTimersByTimeAsync(3999);
    expect(active().actionProps).toBeDefined();
    await jest.advanceTimersByTimeAsync(1);
    expect(active().actionProps).toBeUndefined();
  } finally {
    unsubscribeStore();
    unsubscribeManager();
    store.clearTimers();
    if (document) Object.defineProperty(globalThis, "document", document);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
