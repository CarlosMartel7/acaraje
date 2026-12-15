import { code } from "ts-poet";

export const writeQueryKeys = () => code`
/** Central query-key factory — keep API-route consumers in sync so invalidation stays reliable. */
export const queryKeys = {
  schemas: ["schemas"] as const,
  relations: ["relations"] as const,
  routines: {
    list: ["routines", "list"] as const,
    detail: (id: string) => ["routines", "detail", id] as const,
  },
  views: {
    list: ["views", "list"] as const,
    rows: (id: string, params: Record<string, unknown>) => ["views", "rows", id, params] as const,
    definition: (id: string) => ["views", "definition", id] as const,
  },
  stats: ["stats"] as const,
  triggers: {
    list: (scope: string) => ["triggers", "list", scope] as const,
    detail: (id: string) => ["triggers", "detail", id] as const,
    audit: () => ["triggers", "audit"] as const,
  },
  crud: {
    list: (model: string, params: Record<string, unknown>) => ["crud", model, "list", params] as const,
    detail: (model: string, id: string) => ["crud", model, "detail", id] as const,
    options: (model: string, search: string = "") => ["crud", model, "options", search] as const,
    all: (model: string) => ["crud", model] as const,
  },
  drive: {
    storageConfig: ["drive", "storage-config"] as const,
    folders: ["drive", "folders"] as const,
    contents: (prefix: string) => ["drive", "contents", prefix] as const,
  },
  seed: {
    counts: ["seed", "counts"] as const,
    config: ["seed", "config"] as const,
  },
  presets: {
    all: ["presets"] as const,
    list: (source: string) => ["presets", "list", source] as const,
  },
  audit: {
    list: (params: Record<string, unknown>) => ["audit", "list", params] as const,
    event: (id: number | null, offset: number) => ["audit", "event", id, offset] as const,
    history: (model: string, id: string) => ["audit", "history", model, id] as const,
  },
};
`;

export default writeQueryKeys;
