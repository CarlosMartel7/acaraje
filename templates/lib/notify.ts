import { code, imp } from "ts-poet";

const Toast = imp("Toast@@base-ui/react/toast")

// The panel's one notification API. The flow that starts an explicit action (a button handler, a
// dialog) reports its outcome here; API hooks only run requests and update the cache, so an action
// never produces two toasts. components/ui/toast.tsx renders what this manager holds.
//
// Rules kept here rather than in each caller:
// - track() shows Loading only once an action has been pending for LOADING_DELAY_MS, and replaces
//   that same toast with the result; a fast action shows its result directly.
// - Success closes after SUCCESS_MS, Alert and Error after ATTENTION_MS (paused while the pointer or
//   focus is on the stack); Loading stays until the action settles.
// - At most TOAST_LIMIT toasts show. When a new one would exceed it, the oldest plain success (no
//   action) is closed first; pending actions, failures and available actions are kept, and any
//   overflow waits hidden (Base UI's "limited" toasts) until a slot frees up.
// - An action belongs to the operation that supplies it: that operation decides its expiresAt. Once
//   it passes, the button is removed, even from a toast still waiting hidden, and clicks are ignored.
export const writeNotify = () => code`
export type ToastKind = "success" | "alert" | "error";

export type ToastAction = {
  label: string;
  onClick: () => void;
  // Epoch milliseconds after which the action is no longer offered. Omit for no expiry.
  expiresAt?: number;
};

export type ToastMessage = string | { title: string; description?: string; action?: ToastAction };

// A settled action's toast: a plain message is a success; give a kind for a partial result (alert)
// or a failure that resolved instead of throwing (error).
export type ToastOutcome = ToastMessage | { kind: ToastKind; title: string; description?: string; action?: ToastAction };

export type TrackMessages<T> = {
  loading: string;
  success: ToastOutcome | ((result: T) => ToastOutcome);
  // null: the screen shows the error where the user acts on it, so no Error toast; a Loading toast
  // already showing just closes.
  error: ToastMessage | ((error: unknown) => ToastMessage) | null;
};

export const TOAST_LIMIT = 3;
export const LOADING_DELAY_MS = 300;
export const SUCCESS_MS = 4000;
export const ATTENTION_MS = 8000;

export const toastManager = ${Toast}.createToastManager();

type Entry = { kind: ToastKind | "loading"; hasAction: boolean; expiry?: ReturnType<typeof setTimeout> };

// The toasts this module has opened and not yet seen close, oldest first (Map keeps insertion order).
const open = new Map<string, Entry>();

type Shown = { kind: ToastKind; title: string; description?: string; action?: ToastAction };

function shown(result: ToastOutcome, kind: ToastKind = "success"): Shown {
  if (typeof result === "string") return { kind, title: result };
  return "kind" in result ? result : { kind, ...result };
}

function forget(id: string) {
  const entry = open.get(id);
  if (entry?.expiry) clearTimeout(entry.expiry);
  open.delete(id);
}

function live(action: ToastAction | undefined): action is ToastAction {
  return action !== undefined && (action.expiresAt === undefined || action.expiresAt > Date.now());
}

function options(id: string, { kind, title, description, action }: Shown) {
  const offered = live(action) ? action : undefined;
  const duration = kind === "success" ? SUCCESS_MS : ATTENTION_MS;
  return {
    title,
    description,
    type: kind,
    priority: kind === "success" ? ("low" as const) : ("high" as const),
    // A toast offering an action stays at least as long as the action does.
    timeout: offered?.expiresAt ? Math.max(duration, offered.expiresAt - Date.now()) : duration,
    actionProps: offered
      ? {
          children: offered.label,
          onClick: () => {
            if (!live(offered)) return;
            toastManager.close(id);
            offered.onClick();
          },
        }
      : undefined,
  };
}

function remember(id: string, kind: Entry["kind"], action?: ToastAction) {
  const entry: Entry = { kind, hasAction: live(action) };
  const previous = open.get(id);
  if (previous?.expiry) clearTimeout(previous.expiry);
  if (entry.hasAction && action?.expiresAt !== undefined) {
    entry.expiry = setTimeout(() => {
      const current = open.get(id);
      if (!current) return;
      current.hasAction = false;
      toastManager.update(id, { actionProps: undefined });
    }, action.expiresAt - Date.now());
  }
  open.set(id, entry);
}

// Makes room for one more toast by closing the oldest plain successes past the limit.
function makeRoom() {
  let excess = open.size - TOAST_LIMIT;
  for (const [id, entry] of open) {
    if (excess <= 0) break;
    if (entry.kind === "success" && !entry.hasAction) {
      toastManager.close(id);
      forget(id);
      excess -= 1;
    }
  }
}

let sequence = 0;

function nextId(): string {
  sequence += 1;
  return \`notify-\${sequence}\`;
}

function add(message: Shown): string {
  const id = nextId();
  toastManager.add({ id, ...options(id, message), onClose: () => forget(id) });
  remember(id, message.kind, message.action);
  makeRoom();
  return id;
}

function settle(id: string | undefined, message: Shown): string {
  // The Loading toast may have been dismissed meanwhile; the result then gets a toast of its own.
  if (id === undefined || !open.has(id)) return add(message);
  toastManager.update(id, options(id, message));
  remember(id, message.kind, message.action);
  return id;
}

export const notify = {
  success: (message: ToastMessage) => add(shown(message, "success")),
  alert: (message: ToastMessage) => add(shown(message, "alert")),
  error: (message: ToastMessage) => add(shown(message, "error")),
  close: (id: string) => {
    toastManager.close(id);
    forget(id);
  },

  /**
   * Reports one action from start to finish in a single toast: Loading once \`work\` has been
   * pending for LOADING_DELAY_MS, then its outcome in place. Resolves or rejects like \`work\`.
   */
  async track<T>(work: Promise<T>, messages: TrackMessages<T>): Promise<T> {
    let id: string | undefined;
    const delay = setTimeout(() => {
      const loadingId = nextId();
      toastManager.add({ id: loadingId, title: messages.loading, type: "loading", priority: "low", onClose: () => forget(loadingId) });
      remember(loadingId, "loading");
      makeRoom();
      id = loadingId;
    }, LOADING_DELAY_MS);

    try {
      const result = await work;
      clearTimeout(delay);
      settle(id, shown(typeof messages.success === "function" ? messages.success(result) : messages.success));
      return result;
    } catch (err) {
      clearTimeout(delay);
      if (messages.error === null) {
        if (id !== undefined) notify.close(id);
      } else {
        settle(id, shown(typeof messages.error === "function" ? messages.error(err) : messages.error, "error"));
      }
      throw err;
    }
  },
};
`;

export default writeNotify;
