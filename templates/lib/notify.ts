import { code, imp } from "ts-poet";

const Toast = imp("Toast@@base-ui/react/toast")

// The panel's one notification API. The flow that starts an explicit action (a button handler, a
// dialog) reports its outcome here; API hooks only run requests and update the cache, so an action
// never produces two toasts. components/ui/toast.tsx renders what this manager holds.
export const writeNotify = () => code`
export type ToastKind = "success" | "alert" | "error";

export type ToastMessage = string | { title: string; description?: string };

// A settled action's toast: a plain message is a success; give a kind for a partial result (alert)
// or a failure that resolved instead of throwing (error).
export type ToastOutcome = ToastMessage | { kind: ToastKind; title: string; description?: string };

export type TrackMessages<T> = {
  loading: string;
  success: ToastOutcome | ((result: T) => ToastOutcome);
  error: ToastMessage | ((error: unknown) => ToastMessage);
};

export const TOAST_LIMIT = 3;

export const toastManager = ${Toast}.createToastManager();

function content(message: ToastMessage) {
  return typeof message === "string" ? { title: message } : message;
}

function outcome(result: ToastOutcome): { kind: ToastKind; title: string; description?: string } {
  if (typeof result === "string") return { kind: "success", title: result };
  return "kind" in result ? result : { kind: "success", ...result };
}

function show(kind: ToastKind, message: ToastMessage): string {
  return toastManager.add({ ...content(message), type: kind, priority: kind === "success" ? "low" : "high" });
}

/** The message to show for a failed action: the error's own message when it has one. */
export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export const notify = {
  success: (message: ToastMessage) => show("success", message),
  alert: (message: ToastMessage) => show("alert", message),
  error: (message: ToastMessage) => show("error", message),
  close: (id: string) => toastManager.close(id),

  /**
   * Reports one action from start to finish in a single toast: Loading while \`work\` runs, then
   * its outcome in place. Resolves or rejects like \`work\`.
   */
  async track<T>(work: Promise<T>, messages: TrackMessages<T>): Promise<T> {
    const id = toastManager.add({ title: messages.loading, type: "loading", priority: "low" });
    try {
      const result = await work;
      const { kind, ...message } = outcome(typeof messages.success === "function" ? messages.success(result) : messages.success);
      toastManager.update(id, { ...message, type: kind, priority: kind === "success" ? "low" : "high" });
      return result;
    } catch (err) {
      const message = typeof messages.error === "function" ? messages.error(err) : messages.error;
      toastManager.update(id, { ...content(message), type: "error", priority: "high" });
      throw err;
    }
  },
};
`;

export default writeNotify;
