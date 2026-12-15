import { code, imp } from "ts-poet";

const initTRPC = imp("initTRPC@@trpc/server")
const TRPCError = imp("TRPCError@@trpc/server")
const requireAuth = imp("requireAuth@@/lib/auth/require-auth")
const AuthError = imp("AuthError@@/lib/auth/require-auth")

// tRPC counterpart of the per-route requireAuth checks: proxy.ts already rejects any
// unauthenticated /api/* request (/api/trpc included), and protectedProcedure re-checks the
// session per call so a procedure is never reachable without one. In a Better Auth panel
// requireAuth also applies the access rule: a signed-in user without access gets FORBIDDEN.
//
// No transformer (superjson) on purpose — responses stay plain JSON exactly like the REST
// routes', so Dates arrive as ISO strings and every component renders them the same in both
// flavors. Add one here (and to lib/trpc/client.ts's links) if you'd rather get real Dates back.
export const writeTrpcInit = () => code`
export async function createTRPCContext(opts: { req: Request; resHeaders: Headers }) {
  return { req: opts.req, resHeaders: opts.resHeaders };
}

// A record write refused for its mapped fields (lib/crud/field-writes.ts's FieldValidationError)
// carries one issue per field; they are passed on in the error's data so the form can show each at
// its field, like the REST routes' fieldIssues. A refused reversal's reason (lib/crud/reversals.ts)
// is passed on the same way, like the REST routes' reason.
const t = ${initTRPC}.context<Awaited<ReturnType<typeof createTRPCContext>>>().create({
  errorFormatter({ shape, error }) {
    const cause = error.cause as { fieldIssues?: unknown; reason?: unknown } | undefined;
    const fieldIssues = Array.isArray(cause?.fieldIssues) ? { fieldIssues: cause.fieldIssues } : {};
    const reason = typeof cause?.reason === "string" ? { reason: cause.reason } : {};
    return { ...shape, data: { ...shape.data, ...fieldIssues, ...reason } };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

async function authorizedSession() {
  try {
    return await ${requireAuth}();
  } catch (error) {
    if (!(error instanceof ${AuthError})) throw error;
    throw new ${TRPCError}({ code: error.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", message: error.message });
  }
}

export const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  const session = await authorizedSession();
  return next({ ctx: { ...ctx, session } });
});

/** An unexpected failure answers \`fallback\`: its own message can hold hosts, SQL or tokens, so it
 *  is only logged on the server (the route handler logs every INTERNAL_SERVER_ERROR with its
 *  cause). A TRPCError thrown on purpose (NOT_FOUND, BAD_REQUEST, ...) is passed through untouched,
 *  so a router keeps an actionable message by throwing one. */
export function internalError(err: unknown, fallback: string): never {
  if (err instanceof ${TRPCError}) throw err;
  // An error the panel made to be shown (lib/audit/context.ts's AuditEventTooLargeError) names its
  // tRPC code, and its message carries no driver detail.
  const trpcCode = err instanceof Error ? (err as { trpcCode?: unknown }).trpcCode : undefined;
  if (trpcCode === "PAYLOAD_TOO_LARGE") throw new ${TRPCError}({ code: trpcCode, message: (err as Error).message });
  throw new ${TRPCError}({ code: "INTERNAL_SERVER_ERROR", message: fallback, cause: err });
}
`;

export default writeTrpcInit;
