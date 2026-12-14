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
// - An action belongs to the operation that supplies it: that operation decides its offerMs and
//   expiresAt. offerMs counts down only while the stack isn't paused (pointer or focus on it, the
//   same pause Base UI gives the toasts' own timers); expiresAt ends the action outright. Once
//   it passes, the button is removed, even from a toast still waiting hidden, and clicks are ignored.
export const writeNotify = () => code`
export type ToastKind = "success" | "alert" | "error";

export type ToastAction = {
  label: string;
  onClick: () => void;
  // Epoch milliseconds after which the action is no longer offered, paused or not. Omit for no expiry.
  expiresAt?: number;
  // How long the action is offered while the stack is on screen and not paused. The countdown
  // stops while the pointer or focus is on the toasts and resumes when they leave.
  offerMs?: number;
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

type Entry = {
  kind: ToastKind | "loading";
  hasAction: boolean;
  expiry?: ReturnType<typeof setTimeout>;
  // An action's hard deadline (epoch ms), and what is left of its offerMs countdown since countingSince.
  deadline?: number;
  remaining?: number;
  countingSince?: number;
};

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

// Why the toasts are paused: the pointer is over them, focus is inside them, or both.
const pausedBy = new Set<"pointer" | "focus">();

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
    timeout:
      offered?.offerMs !== undefined
        ? Math.max(duration, offered.offerMs)
        : offered?.expiresAt
          ? Math.max(duration, offered.expiresAt - Date.now())
          : duration,
    actionProps: offered
      ? {
          children: offered.label,
          onClick: () => {
            if (!live(offered) || !open.get(id)?.hasAction) return;
            forget(id);
            toastManager.close(id);
            offered.onClick();
          },
        }
      : undefined,
  };
}

function withdraw(id: string) {
  const current = open.get(id);
  if (!current) return;
  if (current.expiry) clearTimeout(current.expiry);
  current.hasAction = false;
  current.expiry = undefined;
  toastManager.update(id, { actionProps: undefined });
}

// Sets the timer that withdraws an entry's action: at its deadline, or when its offer countdown
// runs out, whichever comes first; only the deadline while the stack is paused.
function schedule(id: string, entry: Entry) {
  if (entry.expiry) clearTimeout(entry.expiry);
  entry.expiry = undefined;
  if (!entry.hasAction) return;
  const now = Date.now();
  const untilDeadline = entry.deadline !== undefined ? entry.deadline - now : Infinity;
  const counting = entry.remaining !== undefined && pausedBy.size === 0;
  if (counting) entry.countingSince = now;
  const wait = Math.min(untilDeadline, counting ? entry.remaining! : Infinity);
  if (wait === Infinity) return;
  entry.expiry = setTimeout(() => withdraw(id), Math.max(0, wait));
}

function remember(id: string, kind: Entry["kind"], action?: ToastAction) {
  const entry: Entry = { kind, hasAction: live(action), deadline: action?.expiresAt, remaining: action?.offerMs };
  const previous = open.get(id);
  if (previous?.expiry) clearTimeout(previous.expiry);
  open.set(id, entry);
  schedule(id, entry);
}

// Stops or resumes every offer countdown, keeping what was left of each.
function setPaused(reason: "pointer" | "focus", paused: boolean) {
  const was = pausedBy.size > 0;
  if (paused) pausedBy.add(reason);
  else pausedBy.delete(reason);
  if (was === pausedBy.size > 0) return;
  const now = Date.now();
  for (const [id, entry] of open) {
    if (!entry.hasAction || entry.remaining === undefined) continue;
    // Pausing keeps what is left of the countdown; resuming restarts it from there (schedule).
    if (!was && entry.countingSince !== undefined) entry.remaining = Math.max(0, entry.remaining - (now - entry.countingSince));
    entry.countingSince = undefined;
    schedule(id, entry);
  }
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
  /**
   * Pauses or resumes the actions' offer countdowns while the pointer (or focus) is on the toasts.
   * components/ui/toast.tsx reports it from the stack, as Base UI pauses the toasts' own timers.
   */
  pauseActions: (reason: "pointer" | "focus", paused: boolean) => setPaused(reason, paused),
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
