import { AsyncLocalStorage } from "async_hooks";
import fs from "fs";
import path from "path";

import writeTrpcInit from "../../templates/trpc/server/init";
import { ApiLayer } from "../../src/shared/api-layer";
import { loadGeneratedModule, nextServerStub, TEST_ACTOR, TRPCErrorStub } from "./generated-module";

// A generated panel's write, Bulk Update, audit and record history APIs, called the way its UI calls them, for the Audit Logs
// end-to-end tests (tests/audit-panel-e2e.test.ts on SQLite, tests/audit-db on every database).
// The panel's own route handlers or tRPC routers run, with its own server/trpc/init.ts and
// lib/audit/actor.ts; only the database client, Next.js and the session are provided.

/** What a call answered: REST's status and JSON body, or tRPC's result (200) or error. */
export interface Answer {
  status: number;
  body: any;
}

/** A write's answer when it was made offering Undo, with the ticket it carried (null when none). */
export interface UndoableAnswer extends Answer {
  undo: { id: string; windowMs: number; holdMs: number } | null;
}

const TRPC_STATUS: Record<string, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  UNPROCESSABLE_CONTENT: 422,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  PAYLOAD_TOO_LARGE: 413,
  INTERNAL_SERVER_ERROR: 500,
};

// "@trpc/server" whose procedures run their middleware, then their resolver with the validated
// input, and the panel's session: `account()` is who is signed in for the current request (null
// when nobody is), for the login checks of REST (requireAuthResponse) and tRPC (requireAuth) and
// for the actor lib/audit/actor.ts records.
function panelServer(account: () => string | null) {
  class AuthError extends Error {
    status = 401 as const;
  }
  const builder = (schema?: any, middleware: any[] = []): any => {
    const procedure = (fn: any) => ({
      call: async (input: any) => {
        const run = async (index: number, ctx: any): Promise<any> =>
          index < middleware.length
            ? middleware[index]({ ctx, next: (opts?: any) => run(index + 1, opts?.ctx ?? ctx) })
            : fn({ input: schema ? schema.parse(input) : input, ctx });
        return run(0, {});
      },
    });
    return {
      input: (next: any) => builder(next, middleware),
      use: (fn: any) => builder(schema, [...middleware, fn]),
      query: procedure,
      mutation: procedure,
    };
  };
  return {
    "@trpc/server": { TRPCError: TRPCErrorStub, initTRPC: { context: () => ({ create: () => ({ router: (procedures: any) => procedures, procedure: builder() }) }) } },
    "@/lib/auth/require-auth": {
      AuthError,
      requireAuth: async () => {
        const username = account();
        if (username === null) throw new AuthError("Unauthorized");
        return { username };
      },
      requireAuthResponse: async () => {
        const username = account();
        return username !== null ? { session: { username } } : { error: nextServerStub.NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
      },
    },
    "@/lib/auth/session": { getSession: async () => (account() === null ? null : { username: account() }) },
  };
}

export interface AuditPanelOptions {
  dir: string;
  api: ApiLayer;
  /** The model the writes target. */
  model: string;
  /** The database client stub: { "@/lib/db": { db } } or { "@/lib/prisma": { prisma } }. */
  client: Record<string, unknown>;
  /** Reads one record of `model` as the panel's handlers return it (for the duplication version). */
  readRow: (id: number) => Promise<Record<string, unknown>>;
}

export function auditPanel({ dir, api, model, client, readRow }: AuditPanelOptions) {
  if (api === "trpc") {
    fs.mkdirSync(path.join(dir, "server", "trpc"), { recursive: true });
    fs.writeFileSync(path.join(dir, "server", "trpc", "init.ts"), writeTrpcInit().toString());
  }
  // Who is signed in: TEST_ACTOR, or nobody, unless a request runs `as` another account.
  const session = { signedIn: true };
  const requestAccount = new AsyncLocalStorage<string>();
  const account = () => requestAccount.getStore() ?? (session.signedIn ? TEST_ACTOR : null);
  const server = panelServer(account);
  const actor = loadGeneratedModule(dir, "lib/audit/actor.ts", server);
  const stubs = { ...client, "next/server": nextServerStub, ...server, "@/lib/audit/actor": actor };
  // Loaded once: every handler shares one module tree (and so one copy of each error class).
  const crud = api === "trpc" ? loadGeneratedModule(dir, "server/trpc/routers/crud/index.ts", stubs).crudRouter : null;
  const audit = api === "trpc" ? loadGeneratedModule(dir, "server/trpc/routers/audit.ts", stubs).auditRouter : null;
  const undo = api === "trpc" ? loadGeneratedModule(dir, "server/trpc/routers/undo.ts", stubs).undoRouter : null;
  const { recordVersion } = loadGeneratedModule(dir, "lib/crud/duplication.ts", stubs);
  const route = (file: string) => loadGeneratedModule(dir, file, stubs);
  const params = (id: unknown) => ({ params: Promise.resolve({ id: String(id) }) });
  const json = (body: unknown, headers: Record<string, string> = {}) => ({ json: async () => body, headers: new Headers(headers) });

  const viaTrpc = async (call: () => Promise<unknown>, serialize = false): Promise<Answer> => {
    try {
      const body = await call();
      return { status: 200, body: serialize ? await Response.json(body).json() : body };
    } catch (err: any) {
      const reason = err.cause?.reason;
      return { status: TRPC_STATUS[err.code] ?? (err.issues ? 400 : 500), body: { error: err.message, ...(reason ? { reason } : {}) } };
    }
  };
  // REST asks for Undo with a request header and answers with the ticket in a response header;
  // tRPC's *WithUndo procedures answer { result, undo }.
  const ASK_UNDO = { "X-Acaraje-Undo": "1" };
  const undoViaRest = async (pending: Promise<any>): Promise<UndoableAnswer> => {
    const answer = await pending;
    const ticket = answer.headers?.["X-Acaraje-Undo"];
    return { status: answer.status, body: answer.body, undo: ticket ? JSON.parse(ticket) : null };
  };
  const undoViaTrpc = async (call: () => Promise<any>): Promise<UndoableAnswer> => {
    const answer = await viaTrpc(call);
    return answer.status === 200 ? { status: 200, body: answer.body.result, undo: answer.body.undo } : { ...answer, undo: null };
  };
  const index = () => route(`app/api/crud/${model}/route.ts`);
  const byId = () => route(`app/api/crud/${model}/[id]/route.ts`);

  return {
    session,
    /** Runs `request` signed in as `username`; concurrent requests can each be someone else. */
    as: <T>(username: string, request: () => Promise<T>): Promise<T> => requestAccount.run(username, request),
    create: (data: Record<string, unknown>): Promise<Answer> => (crud ? viaTrpc(() => crud.create.call({ model, data })) : index().POST(json(data))),
    update: (id: number, data: Record<string, unknown>): Promise<Answer> =>
      crud ? viaTrpc(() => crud.update.call({ model, id: String(id), data })) : byId().PUT(json(data), params(id)),
    /** Direct duplication without `values`; Edit before duplication with them. */
    duplicate: async (id: number, copies: number, values?: Record<string, unknown>): Promise<Answer> => {
      const body = { copies, sourceVersion: recordVersion(await readRow(id)), ...(values ? { values } : {}) };
      return crud ? viaTrpc(() => crud.duplicate.call({ model, id: String(id), ...body })) : byId().POST(json(body), params(id));
    },
    remove: (id: number): Promise<Answer> => (crud ? viaTrpc(() => crud.delete.call({ model, id: String(id) })) : byId().DELETE({ headers: new Headers() }, params(id))),
    /** create, update and delete as the panel offers Undo: the answer and the Undo ticket it carries (or null). */
    createWithUndo: (data: Record<string, unknown>): Promise<UndoableAnswer> =>
      crud ? undoViaTrpc(() => crud.createWithUndo.call({ model, data })) : undoViaRest(index().POST(json(data, ASK_UNDO))),
    updateWithUndo: (id: number, data: Record<string, unknown>): Promise<UndoableAnswer> =>
      crud ? undoViaTrpc(() => crud.updateWithUndo.call({ model, id: String(id), data })) : undoViaRest(byId().PUT(json(data, ASK_UNDO), params(id))),
    removeWithUndo: (id: number): Promise<UndoableAnswer> =>
      crud ? undoViaTrpc(() => crud.deleteWithUndo.call({ model, id: String(id) })) : undoViaRest(byId().DELETE(json(null, ASK_UNDO), params(id))),
    /** Redeems an Undo; a refusal's body is { error, reason }. */
    redeemUndo: async (id: string, viaLegacyRoot = false): Promise<Answer> => {
      if (undo) {
        const procedure = viaLegacyRoot ? route("server/trpc/root.ts").appRouter.crud.redeemUndo : undo.redeem;
        return viaTrpc(() => procedure.call({ id }), true);
      }
      const endpoint = loadGeneratedModule(dir, "app/api/undo/route.ts", { ...stubs, "next/server": { NextResponse: Response } });
      const answer = await endpoint.POST(json({ id }));
      return answer instanceof Response ? { status: answer.status, body: await answer.json() } : answer;
    },
    removeMany: (ids: number[]): Promise<Answer> =>
      crud ? viaTrpc(() => crud.deleteMany.call({ model, ids: ids.map(String) })) : index().DELETE(json({ ids })),
    /** A Bulk Update request: REST's PATCH with its intent, or tRPC's bulkPreview and bulkUpdate. */
    bulk: (intent: "preview" | "commit", request: Record<string, unknown>): Promise<Answer> =>
      crud
        ? viaTrpc(() => crud[intent === "preview" ? "bulkPreview" : "bulkUpdate"].call({ model, ...request }))
        : index().PATCH(json({ intent, ...request })),
    importBatch: (requestId: string, work: (trx: any) => Promise<unknown>, context?: unknown) =>
      route("lib/import/ledger.ts").runImportBatch(requestId, model, work, context),
    /** Audit Logs' list or an event's detail; input values may be text, as a query string sends them. */
    auditRead: async (procedure: "list" | "event", input: Record<string, unknown>): Promise<Answer> => {
      if (audit) return viaTrpc(() => audit[procedure].call(input));
      const { id, ...query } = input;
      const url = "http://panel.test/api/audit" + (procedure === "event" ? "/" + id : "") + "?" + new URLSearchParams(query as Record<string, string>);
      return procedure === "list" ? route("app/api/audit/route.ts").GET({ url }) : route("app/api/audit/[id]/route.ts").GET({ url }, params(id));
    },
    /** A record's history (Record History's endpoint), as the History tab asks for it. */
    history: async (input: Record<string, unknown>): Promise<Answer> => {
      if (audit) return viaTrpc(() => audit.history.call(input));
      const url = "http://panel.test/api/audit/history?" + new URLSearchParams(input as Record<string, string>);
      return route("app/api/audit/history/route.ts").GET({ url });
    },
    reviewRestore: (id: number, event: number): Promise<Answer> => {
      const input = { model, id: String(id), event };
      if (audit) return viaTrpc(() => audit.restorePreview.call(input));
      const url = "http://panel.test/api/audit/history/restore?" + new URLSearchParams({ ...input, event: String(event) });
      return route("app/api/audit/history/restore/route.ts").GET({ url });
    },
    restore: (id: number, event: number, version: string): Promise<Answer> => {
      const input = { model, id: String(id), event, version };
      return audit ? viaTrpc(() => audit.restore.call(input)) : route("app/api/audit/history/restore/route.ts").POST(json(input));
    },
  };
}
