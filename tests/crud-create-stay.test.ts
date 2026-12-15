import { generateComponents } from "../src/steps/generate-components";
import { cleanupProjects, generatedProject, read } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";

afterAll(cleanupProjects);

test.each(["rest", "trpc"] as const)("%s create form stays open and resets only after an opted-in success", async (api) => {
  const dir = generatedProject({ orm: "pure-sql", api });
  generateComponents("Acaraje", api, dir);
  const formDirectory = "components/routes/crud/[model]/new";
  const state: unknown[] = [];
  let index = 0;
  const push = jest.fn();
  const undo = { id: "undo-1" };
  const offerUndo = jest.fn();
  const failure = new Error("Record refused");
  const mutation = {
    error: null as Error | null,
    mutateAsync: jest.fn(async () => {
      if (mutation.error) throw mutation.error;
      return { undo };
    }),
  };
  const { default: useCreate } = loadGeneratedModule(dir, `${formDirectory}/[[api-calls]].tsx`, {
    react: {
      useMemo: (getValue: () => unknown) => getValue(),
      useState: (initial: unknown) => {
        const slot = index++;
        if (slot === state.length) state.push(initial);
        return [state[slot], (next: unknown) => {
          state[slot] = typeof next === "function" ? next(state[slot]) : next;
        }];
      },
    },
    "next/navigation": { useParams: () => ({ model: "Product" }), useRouter: () => ({ push }) },
    "@/lib/acaraje-routes": { acarajePath: (route: string) => `/acaraje${route}` },
    "@/query/hooks/use-schemas": { useSchemas: () => ({}) },
    "@/query/hooks/use-crud": { useCrudCreateWithUndo: () => mutation },
    "@/components/routes/crud/[model]/undo-toast": { useOfferUndo: () => offerUndo },
    "@/lib/notify": {
      notify: {
        track: async (operation: Promise<{ undo: unknown }>, messages: { success: (result: { undo: unknown }) => unknown }) => {
          const result = await operation;
          messages.success(result);
          return result;
        },
      },
    },
  });
  const render = () => {
    index = 0;
    return useCreate();
  };

  expect(render().stayOnPage).toBe(false);
  await render().handleSubmit({ name: "First" });
  expect(push).toHaveBeenCalledWith("/acaraje/crud/Product");
  expect(render().formVersion).toBe(0);

  render().setStayOnPage(true);
  mutation.error = failure;
  await render().handleSubmit({ name: "Second" });
  expect(render().formVersion).toBe(0);
  expect(render().error).toBe(failure.message);
  expect(push).toHaveBeenCalledTimes(1);

  mutation.error = null;
  await render().handleSubmit({ name: "Second" });
  expect(render()).toMatchObject({ stayOnPage: true, formVersion: 1, error: null });
  expect(push).toHaveBeenCalledTimes(1);
  expect(offerUndo).toHaveBeenCalledTimes(2);
  expect(offerUndo).toHaveBeenLastCalledWith(undo);

  const form = read(dir, formDirectory, "index.tsx");
  expect(form).toMatch(/<DynamicForm\s+key=\{formVersion\}/);
  expect(form).toContain("checked={stayOnPage}");
});
