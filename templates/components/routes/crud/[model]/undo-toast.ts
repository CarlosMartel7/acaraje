import { code, imp } from "ts-poet";

const notify = imp("notify@@/lib/notify")
const ToastAction = imp("t:ToastAction@@/lib/notify")
const ToastOutcome = imp("t:ToastOutcome@@/lib/notify")
const ToastMessage = imp("t:ToastMessage@@/lib/notify")
const UndoTicket = imp("t:UndoTicket@@/lib/crud/undo-contract")
const ReversalOutcome = imp("t:ReversalOutcome@@/lib/crud/reversals")
const useCrudUndo = imp("useCrudUndo@@/query/hooks/use-crud")

// Toast Undo for one record's create, edit or delete: the success toast's Undo action, and the
// toasts its redemption settles to. The ticket's data stays on the server (lib/crud/undo.ts); the
// browser only holds its id. The pure parts are exported so their rules can be tested alone.
export const writeUndoToast = () => code`
/**
 * How much earlier than the server's hold the toast stops offering Undo, for the time the write's
 * answer took to arrive: a click the toast still offers always reaches a ticket the server keeps.
 */
export const UNDO_CLOCK_MARGIN_MS = 2_000;

/**
 * The Undo action for a write's ticket, or none when the write can't be undone. It is offered for
 * the ticket's window, a countdown that pauses while the pointer or focus is on the toasts, and
 * never past the server's hold.
 */
export function undoAction(ticket: ${UndoTicket} | null, redeem: (ticketId: string) => void, now = Date.now()): ${ToastAction} | undefined {
  if (!ticket) return undefined;
  return {
    label: "Undo",
    onClick: () => redeem(ticket.id),
    offerMs: ticket.windowMs,
    expiresAt: now + Math.max(0, ticket.holdMs - UNDO_CLOCK_MARGIN_MS),
  };
}

/** The toast after a successful Undo: what happened to the record, and no further Undo. */
export function undoneMessage(outcome: ${ReversalOutcome}): ${ToastOutcome} {
  const record = "The " + outcome.model + " record";
  if (outcome.operation === "DELETE") return { title: "Undone", description: record + " was removed again." };
  if (outcome.operation === "INSERT") return { title: "Undone", description: record + " was recreated with its original values." };
  return { title: "Undone", description: record + " has its values from before the change again." };
}

/**
 * The toast after a refused or failed Undo. A refusal's message comes from the server, written for
 * the admin, and nothing was changed; any other failure may have happened after the Undo ran.
 */
export function undoFailure(err: unknown): ${ToastMessage} {
  const reason = (err as { reason?: unknown } | null)?.reason;
  if (typeof reason === "string" && err instanceof Error && err.message) {
    return { title: "Couldn't undo", description: err.message };
  }
  return { title: "Couldn't undo", description: "The server didn't confirm it. Refresh to see the record as it is now." };
}

/**
 * Offers Undo in a success toast: \`offerUndo(ticket)\` gives the toast's action (or none), and
 * clicking it redeems the ticket in a toast of its own, which can finish after the first one
 * closes. \`onUndone\` runs after a successful Undo (the hook already refreshed the panel).
 */
export function useOfferUndo(model: string) {
  const undo = ${useCrudUndo}(model);
  return (ticket: ${UndoTicket} | null, onUndone?: (outcome: ${ReversalOutcome}) => void): ${ToastAction} | undefined =>
    undoAction(ticket, (ticketId) => {
      ${notify}
        .track(undo.mutateAsync(ticketId), { loading: "Undoing…", success: undoneMessage, error: undoFailure })
        .then((outcome) => onUndone?.(outcome))
        .catch(() => {
          // Reported by the toast.
        });
    });
}
`;

export default writeUndoToast;
