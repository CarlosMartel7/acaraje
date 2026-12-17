import { code, imp } from "ts-poet";

const useCallback = imp("useCallback@react")
const useEffect = imp("useEffect@react")
const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const useSchemas = imp("useSchemas@@/query/hooks/use-schemas")
const useSeedCounts = imp("useSeedCounts@@/query/hooks/use-seed")
const useSeederConfig = imp("useSeederConfig@@/query/hooks/use-seed")
const useSeedModel = imp("useSeedModel@@/query/hooks/use-seed")
const useSetSeederConfigCache = imp("useSetSeederConfigCache@@/query/hooks/use-seed")
const notify = imp("notify@@/lib/notify")
const ToastOutcome = imp("t:ToastOutcome@@/lib/notify")
const seedDependencyOrder = imp("seedDependencyOrder@@/lib/seeder/dependency-order")

export const writeSeederApiCallsComponent = () => code`
export interface ModelInfo {
  name: string;
  fieldCount: number;
}

export interface SeedResult {
  created: number;
  errors: string[];
}

// What one model's run produced: records created, rows that failed, and whether the request itself
// failed. The model's card shows the details; toasts only summarize.
interface SeedOutcome {
  created: number;
  failed: number;
  requestFailed: boolean;
  skipped?: boolean;
}

const records = (n: number) => \`\${n.toLocaleString()} \${n === 1 ? "record" : "records"}\`;

export interface ModelState {
  count: number;
  loading: boolean;
  result: SeedResult | null;
  error: string | null;
  expanded: boolean;
}

export default function AcarajeCalls_seeder() {
  const { data: schema, isLoading: schemaLoading } = ${useSchemas}();
  const { data: seedData, isLoading: countsLoading } = ${useSeedCounts}();
  const { data: seederConfig, isLoading: configLoading } = ${useSeederConfig}();
  const seedMutation = ${useSeedModel}();

  const [counts, setCounts] = ${useState}<Record<string, number>>({});
  const [states, setStates] = ${useState}<Record<string, ModelState>>({});
  const [batch, setBatch] = ${useState}<"all" | "ordered" | null>(null);
  const busy = !!batch || Object.values(states).some(state => state.loading);

  const { models, blocked } = ${useMemo}(() => {
    if (!schema) return { models: [], blocked: [] };
    const { ordered, blocked } = ${seedDependencyOrder}(schema);
    const fieldCounts = new Map(schema.models.map((model) => [model.name, model.fields.length]));
    const models: ModelInfo[] = [...ordered, ...blocked].map((name) => ({ name, fieldCount: fieldCounts.get(name)! }));
    return { models, blocked };
  }, [schema]);

  ${useEffect}(() => {
    if (!seedData) return;
    setCounts(seedData.counts || {});
  }, [seedData]);

  ${useEffect}(() => {
    if (models.length === 0) return;
    setStates((prev) => {
      const next = { ...prev };
      for (const m of models) {
        if (!next[m.name]) next[m.name] = { count: 5, loading: false, result: null, error: null, expanded: false };
      }
      return next;
    });
  }, [models]);

  const updateState = ${useCallback}((model: string, patch: Partial<ModelState>) => {
    setStates((prev) => ({ ...prev, [model]: { ...prev[model], ...patch } }));
  }, []);

  const setAllCounts = (count: number) => {
    setStates(prev => {
      const next = { ...prev };
      for (const model of models) next[model.name] = { ...prev[model.name], count };
      return next;
    });
  };

  const setSeederConfig = ${useSetSeederConfigCache}();

  // Seeds one model and records the result on its card; reports nothing itself.
  const runSeed = ${useCallback}(
    async (modelName: string): Promise<SeedOutcome> => {
      const count = states[modelName]?.count || 5;
      updateState(modelName, { loading: true, result: null, error: null });
      try {
        const json = await seedMutation.mutateAsync({ modelName, count });
        updateState(modelName, { result: json, loading: false });
        setCounts((prev) => ({ ...prev, [modelName]: (prev[modelName] || 0) + json.created }));
        return { created: json.created, failed: json.errors.length, requestFailed: false };
      } catch (err: any) {
        updateState(modelName, { error: err.message, loading: false });
        return { created: 0, failed: 0, requestFailed: true };
      }
    },
    [states, updateState, seedMutation],
  );

  const seedModel = ${useCallback}(
    async (modelName: string) => {
      await ${notify}.track(runSeed(modelName), {
        loading: \`Seeding \${modelName}…\`,
        success: ({ created, failed, requestFailed }): ${ToastOutcome} => {
          if (requestFailed || created === 0) {
            return { kind: "error", title: \`Couldn't seed \${modelName}\`, description: "See its card for the details." };
          }
          if (failed > 0) {
            return {
              kind: "alert",
              title: \`Created \${created.toLocaleString()} of \${records(created + failed)} for \${modelName}\`,
              description: \`\${failed.toLocaleString()} failed. See its card for the errors.\`,
            };
          }
          return \`Created \${records(created)} for \${modelName}\`;
        },
        error: \`Couldn't seed \${modelName}\`,
      });
    },
    [runSeed],
  );

  const runBatch = async (mode: "all" | "ordered") => {
    if (busy || !schema || !models.length || (mode === "all" && blocked.length)) return;
    setBatch(mode);
    const run = async () => {
      const outcomes: SeedOutcome[] = [];
      const available = new Set(Object.keys(counts).filter(name => counts[name] > 0));
      const plan = ${seedDependencyOrder}(schema, available);
      for (const name of [...plan.ordered, ...plan.blocked]) {
        if (mode === "ordered") {
          const missing = [...plan.dependencies.get(name)!.required].filter(parent => !available.has(parent));
          if (missing.length) {
            updateState(name, { result: null, expanded: false, error: "Skipped. Seed these required models first: " + missing.join(", ") });
            outcomes.push({ created: 0, failed: 0, requestFailed: false, skipped: true });
            continue;
          }
        }
        const outcome = await runSeed(name);
        if (outcome.created > 0) available.add(name);
        outcomes.push(outcome);
      }
      return outcomes;
    };
    try {
      await ${notify}.track(run(), {
        loading: \`Seeding \${models.length.toLocaleString()} \${models.length === 1 ? "model" : "models"}…\`,
        success: (outcomes): ${ToastOutcome} => {
          const created = outcomes.reduce((sum, o) => sum + o.created, 0);
          const withProblems = outcomes.filter((o) => o.requestFailed || o.failed > 0).length;
          const skipped = outcomes.filter(o => o.skipped).length;
          if (skipped) return {
            kind: "alert",
            title: "Created " + records(created) + " · Skipped " + skipped + (skipped === 1 ? " model" : " models"),
            description: "Check the model cards for missing dependencies and errors.",
          };
          if (withProblems === 0) return \`Created \${records(created)} across \${outcomes.length.toLocaleString()} \${outcomes.length === 1 ? "model" : "models"}\`;
          if (created === 0) return { kind: "error", title: "Couldn't seed any model", description: "See each model's card for the errors." };
          return {
            kind: "alert",
            title: \`Created \${records(created)}; \${withProblems.toLocaleString()} \${withProblems === 1 ? "model" : "models"} had errors\`,
            description: "See the highlighted cards for the details.",
          };
        },
        error: "Couldn't seed the models",
      });
    } finally {
      setBatch(null);
    }
  };

  return {
    models,
    blocked,
    schema: schema ?? null,
    seederConfig: seederConfig ?? null,
    setSeederConfig,
    counts,
    states,
    busy,
    batch,
    setAllCounts,
    loading: schemaLoading || countsLoading || configLoading,
    updateState,
    seedModel,
    seedAll: () => runBatch("all"),
    seedInOrder: () => runBatch("ordered"),
  };
}
`.toString({ prefix: '"use client";' });

export default writeSeederApiCallsComponent;
