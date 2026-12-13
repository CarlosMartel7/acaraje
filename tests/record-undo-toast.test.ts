/**
 * Toast Undo in the browser: the success toast's Undo action and the toasts its redemption settles
 * to (components/routes/crud/[model]/undo-toast.ts), and how the REST hooks ask for Undo and read
 * the ticket back (query/hooks/use-crud.ts), run as generated with stand-ins for TanStack Query and
 * fetch. The pages' wiring, in both API layers, is checked in tests/record-history-view.test.ts.
 */
import { generateComponents } from "../src/steps/generate-components";
import { generateQuery } from "../src/steps/generate-query";
import { loadGeneratedModule } from "./helpers/generated-module";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";

const dir = generatedProject({ orm: "pure-sql", api: "rest" });
afterAll(cleanupProjects);
generateComponents("Acaraje", "rest", dir);
generateQuery("rest", dir);

describe("the Undo action", () => {
  const mutateAsync = jest.fn();
  const track = jest.fn((work: Promise<unknown>, _messages: unknown) => work);
  const { undoAction, undoneMessage, undoFailure, useOfferUndo, UNDO_CLOCK_MARGIN_MS } = loadGeneratedModule(dir, "components/routes/crud/[model]/undo-toast.ts", {
    "@/query/hooks/use-crud": { useCrudUndo: () => ({ mutateAsync }) },
    "@/lib/notify": { notify: { track } },
  });

  test("is offered for the ticket's window, and stops before the server's hold ends", () => {
    const redeem = jest.fn();
    const action = undoAction({ id: "t1", windowMs: 5000, holdMs: 60_000 }, redeem, 1_000);
    expect(action).toMatchObject({ label: "Undo", offerMs: 5000, expiresAt: 1_000 + 60_000 - UNDO_CLOCK_MARGIN_MS });
    action.onClick();
    expect(redeem).toHaveBeenCalledWith("t1");
  });

  test("isn't offered when the write can't be undone", () => {
    expect(undoAction(null, jest.fn())).toBeUndefined();
  });

  test("a clicked offer can report success and refresh the form after the offer expires", async () => {
    let resolve!: (value: unknown) => void;
    const work = new Promise((done) => { resolve = done; });
    mutateAsync.mockReturnValueOnce(work);
    const refreshForm = jest.fn();
    const offer = useOfferUndo("Product")({ id: "t1", windowMs: 5000, holdMs: 60000 }, refreshForm);
    const clock = jest.spyOn(Date, "now");
    try {
      offer.onClick();
      expect(mutateAsync).toHaveBeenCalledWith("t1");
      expect(refreshForm).not.toHaveBeenCalled();

      clock.mockReturnValue(offer.expiresAt + 1);
      const outcome = { model: "Product", id: "1", operation: "UPDATE", record: { id: 1, name: "Lamp" } };
      resolve(outcome);
      await work;

      expect(refreshForm).toHaveBeenCalledWith(outcome);
      expect(track.mock.lastCall?.[1]).toMatchObject({ success: expect.any(Function), error: expect.any(Function) });
    } finally {
      clock.mockRestore();
    }
  });

  test("reports what the Undo did, with no further Undo", () => {
    expect(undoneMessage({ model: "Product", id: "1", action: "Undo", operation: "DELETE", record: null })).toEqual({
      title: "Undone",
      description: "The Product record was removed again.",
    });
    expect(undoneMessage({ model: "Product", id: "1", action: "Undo", operation: "INSERT", record: {} })).toEqual({
      title: "Undone",
      description: "The Product record was recreated with its original values.",
    });
    expect(undoneMessage({ model: "Product", id: "1", action: "Undo", operation: "UPDATE", record: {} })).toEqual({
      title: "Undone",
      description: "The Product record has its values from before the change again.",
    });
  });

  test("shows a refusal's reason as the server words it, and anything else as unconfirmed", () => {
    const refused = Object.assign(new Error("This Product record changed since that change, so nothing was reversed."), { reason: "changed" });
    expect(undoFailure(refused)).toEqual({ title: "Couldn't undo", description: refused.message });
    expect(undoFailure(new Error("Failed to fetch"))).toEqual({
      title: "Couldn't undo",
      description: "The server didn't confirm it. Refresh to see the record as it is now.",
    });
  });
});

describe("the REST hooks", () => {
  const cache = { invalidateQueries: jest.fn(), setQueryData: jest.fn() };
  const hooks = loadGeneratedModule(dir, "query/hooks/use-crud.ts", {
    "@tanstack/react-query": { useMutation: (options: unknown) => options, useQueryClient: () => cache, useQuery: () => ({}), useInfiniteQuery: () => ({}) },
    "@/components/routes/crud/[model]/delete-modal": { CRUD_DELETE_ALL_SENTINEL: "__DELETE_ALL__" },
  });
  const calls: { url: string; init: any }[] = [];
  let answer: { status: number; body: unknown; headers?: Record<string, string> };
  beforeEach(() => {
    calls.length = 0;
    cache.invalidateQueries.mockClear();
    cache.setQueryData.mockClear();
    (globalThis as any).fetch = async (url: string, init: any) => {
      calls.push({ url, init });
      return { ok: answer.status < 400, status: answer.status, statusText: "", json: async () => answer.body, headers: new Headers(answer.headers ?? {}) };
    };
  });
  afterAll(() => delete (globalThis as any).fetch);

  test("a write offering Undo asks for it and reads its ticket from the response", async () => {
    const ticket = { id: "t1", windowMs: 5000, holdMs: 60000 };
    answer = { status: 201, body: { id: 7, name: "Lamp" }, headers: { "X-Acaraje-Undo": JSON.stringify(ticket) } };
    const created = await hooks.useCrudCreateWithUndo("Product").mutationFn({ name: "Lamp" });

    expect(calls[0].url).toBe("/api/crud/Product");
    expect(calls[0].init.headers).toEqual({ "Content-Type": "application/json", "X-Acaraje-Undo": "1" });
    expect(created).toEqual({ result: { id: 7, name: "Lamp" }, undo: ticket });
  });

  test("a write the server can't undo answers without a ticket", async () => {
    answer = { status: 200, body: { success: true } };
    expect(await hooks.useCrudDeleteWithUndo("Product").mutationFn("7")).toEqual({ result: { success: true }, undo: null });
    expect(calls[0]).toMatchObject({ url: "/api/crud/Product/7", init: { method: "DELETE" } });
  });

  test("redeeming refreshes the panel and shows the record as stored; a refusal carries its reason", async () => {
    const outcome = { model: "Product", id: "7", action: "Undo", operation: "UPDATE", record: { id: 7, name: "Lamp" } };
    answer = { status: 200, body: outcome };
    const undo = hooks.useCrudUndo("Product");
    const done = await undo.mutationFn("t1");
    expect(calls[0]).toMatchObject({ url: "/api/undo", init: { method: "POST", body: JSON.stringify({ id: "t1" }) } });
    undo.onSuccess(done);
    expect(cache.setQueryData).toHaveBeenCalledWith(["crud", "Product", "detail", "7"], outcome.record);
    expect(cache.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crud", "Product"] });
    expect(cache.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["audit", "history", "Product", "7"] });

    answer = { status: 409, body: { error: "This Product record changed since that change, so nothing was reversed.", reason: "changed" } };
    await expect(undo.mutationFn("t1")).rejects.toMatchObject({ status: 409, reason: "changed" });
  });
});
