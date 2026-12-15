import { loadGeneratedModule, nextServerStub } from "./generated-module";

export type ImportPanelState = {
  /** Whether requests carry a valid session. */
  signedIn: boolean;
  /** The signed-in session's token payload (a new expiry stands for a new sign-in). */
  session: { username: string; exp: number };
  /** Let the next confirmation commit, then fail its request as if the connection dropped. */
  dropNextCommitResponse: boolean;
  /** The Idempotency-Key of every confirmation sent. */
  commitIds: string[];
};

/**
 * A generated panel's Data Import as the browser reaches it: fetch is routed to the panel's import
 * route handlers (GET /api/import/<Model>, .../preview, .../commit), loaded from `appDir` with the
 * given stubs (the database client, and anything else the test replaces), and the panel's own
 * lib/import/client.ts is returned to drive them. Call `restore` (or let afterEach do it) to put
 * the real fetch back.
 */
export function importPanel(appDir: string, stubs: Record<string, unknown>) {
  const state: ImportPanelState = {
    signedIn: true,
    session: { username: "admin", exp: 1_900_000_000 },
    dropNextCommitResponse: false,
    commitIds: [],
  };
  const allStubs = {
    "next/server": nextServerStub,
    "@/lib/auth/require-auth": {
      requireAuthResponse: async () =>
        state.signedIn ? { session: state.session } : { error: { status: 401, body: { error: "Unauthorized" } } },
    },
    ...stubs,
  };
  const info = loadGeneratedModule(appDir, "app/api/import/[model]/route.ts", allStubs);
  const preview = loadGeneratedModule(appDir, "app/api/import/[model]/preview/route.ts", allStubs);
  const commit = loadGeneratedModule(appDir, "app/api/import/[model]/commit/route.ts", allStubs);
  const client = loadGeneratedModule(appDir, "lib/import/client.ts", allStubs);

  const realFetch = global.fetch;
  global.fetch = (async (url: string, init: RequestInit = {}) => {
    const [, model, action] = url.match(/^\/api\/import\/([^/]+)(?:\/(\w+))?$/)!;
    const req = new Request(`http://localhost${url}`, init);
    const ctx = { params: Promise.resolve({ model: decodeURIComponent(model) }) };
    let res: { status: number; body: unknown };
    if (!action) res = await info.GET(req, ctx);
    else if (action === "preview") res = await preview.POST(req, ctx);
    else {
      state.commitIds.push(req.headers.get("idempotency-key")!);
      res = await commit.POST(req, ctx);
      if (state.dropNextCommitResponse) {
        state.dropNextCommitResponse = false;
        throw new TypeError("Failed to fetch");
      }
    }
    return new Response(JSON.stringify(res.body), { status: res.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  return { client, state, restore: () => void (global.fetch = realFetch) };
}

/** A Web Storage stand-in for the dialog's "already imported" warning. */
export function memoryStorage() {
  const items = new Map<string, string>();
  return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), items };
}
