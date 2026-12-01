import { ApiLayer } from "../shared/api-layer";
import { ChangeSet } from "./schema-diff";

// The schema-dependent routes a panel gets per model, and the files behind each one. A route is
// named by its stable generator identifier: the model name for the model's own route ("Product"),
// or `<Model>/<sub-route>` for the others ("Product/[id]", "Product/options"). Protecting a model
// name protects every route of that model.
//
// Paths are project-relative and use "/" on every platform.
export type RouteFile = { route: string; path: string };

export function routeFiles(model: string, api: ApiLayer): RouteFile[] {
  if (api === "trpc") {
    // One handler file serves every procedure of the model, so each of its routes maps to it.
    return [{ route: model, path: `server/trpc/routers/crud/models/${model}.ts` }];
  }
  return [
    { route: model, path: `app/api/crud/${model}/route.ts` },
    { route: `${model}/[id]`, path: `app/api/crud/${model}/[id]/route.ts` },
    { route: `${model}/options`, path: `app/api/crud/${model}/options/route.ts` },
  ];
}

// Folders created per model (empty unless the developer adds files) that go with its routes.
export function routeFolders(model: string, api: ApiLayer): string[] {
  const folders = [`query/${model}`];
  if (api === "rest") {
    folders.unshift(`app/api/crud/${model}/[id]`, `app/api/crud/${model}/options`, `app/api/crud/${model}`);
  }
  return folders;
}

// Every identifier a model's routes answer to: the model name plus each sub-route.
export function routeIdentifiers(model: string, api: ApiLayer): string[] {
  const ids = new Set([model, ...routeFiles(model, api).map((file) => file.route)]);
  if (api === "trpc") ids.add(`${model}/[id]`).add(`${model}/options`);
  return [...ids];
}

function protectsFile(protectedId: string, model: string, file: RouteFile, api: ApiLayer): boolean {
  if (protectedId === model) return true;
  if (api === "trpc") return protectedId.startsWith(`${model}/`) && routeIdentifiers(model, api).includes(protectedId);
  return protectedId === file.route;
}

export type RouteAction = "create" | "update" | "unchanged" | "remove" | "preserve";

// Why a protected route no longer matches what the generator would write now.
export type ConflictReason = "changed" | "removed" | "target-exists";

export type RouteDecision = {
  model: string;
  action: RouteAction;
  // The protected identifiers that apply to this model's routes.
  protectedRoutes: string[];
  conflict?: ConflictReason;
  reason: string;
};

export type FileAction = {
  path: string;
  model: string;
  route: string;
  // "write" creates or regenerates the file, "remove" deletes it, "keep" leaves it untouched.
  action: "write" | "remove" | "keep";
  protected: boolean;
};

export type RoutePlan = {
  routes: RouteDecision[];
  files: FileAction[];
  // Folders of removed models, deepest first: deleted once their generated files are gone, and
  // only if nothing else (a protected or hand-written file) is left in them.
  removableFolders: string[];
  // Models the shared tRPC crud router must keep dispatching to: current ones plus removed ones
  // whose protected handler file stays in place.
  wiredModels: string[];
  // Protected identifiers that match no route the panel has or will have (often a typo).
  unmatchedProtectedRoutes: string[];
  // Problems the update must not proceed with, such as a protected tRPC handler that doesn't exist.
  blockingIssues: string[];
};

export type RoutePlanInput = {
  changeSet: ChangeSet;
  previousModels: string[];
  currentModels: string[];
  protectedRoutes: string[];
  api: ApiLayer;
  // Whether a project-relative path exists on disk.
  exists: (relativePath: string) => boolean;
};

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Applies acaraje-design.json's protection rules to the detected schema changes before any file
// operation is decided. A protected route is never written or removed; an unprotected route
// follows the schema, including being removed when its model is gone. Renames are never inferred:
// a renamed model is the removal of the old one plus the addition of the new one.
export function planRoutes(input: RoutePlanInput): RoutePlan {
  const { changeSet, api, exists } = input;
  const previous = new Set(input.previousModels);
  const current = new Set(input.currentModels);
  const changed = new Set(changeSet.changedModels);
  // A protected route can outlive its model in lib/parsed-schema.ts: once an update removed the
  // model, later runs only see the route through the protection list and the files on disk. It
  // stays a removed, protected route, preserved and wired, on every run.
  const orphaned = input.protectedRoutes
    .map((id) => id.split("/")[0])
    .filter((model) => !previous.has(model) && !current.has(model))
    .filter((model) => routeFiles(model, api).some((file) => exists(file.path)));
  const models = [...new Set([...previous, ...current, ...orphaned])].sort(compareText);

  const routes: RouteDecision[] = [];
  const files: FileAction[] = [];
  const removableFolders: string[] = [];
  const wiredModels: string[] = [];
  const matched = new Set<string>();

  for (const model of models) {
    const ids = routeIdentifiers(model, api);
    const protectedRoutes = input.protectedRoutes.filter((id) => ids.includes(id)).sort(compareText);
    protectedRoutes.forEach((id) => matched.add(id));
    const modelFiles = routeFiles(model, api).map((file) => ({
      ...file,
      protected: protectedRoutes.some((id) => protectsFile(id, model, file, api)),
    }));
    const isProtected = modelFiles.some((file) => file.protected);
    const fullyProtected = modelFiles.every((file) => file.protected);
    const kept = (file: (typeof modelFiles)[number]): FileAction => ({ path: file.path, model, route: file.route, action: "keep", protected: file.protected });

    if (!current.has(model)) {
      // Removed from the schema: unprotected files go, protected ones stay exactly as they are.
      for (const file of modelFiles) {
        files.push(file.protected ? kept(file) : { path: file.path, model, route: file.route, action: "remove", protected: false });
      }
      if (fullyProtected) {
        routes.push({ model, action: "preserve", protectedRoutes, conflict: "removed", reason: `${model} is no longer in the schema, but its routes are protected, so they were kept.` });
      } else {
        routes.push({
          model,
          action: "remove",
          protectedRoutes,
          ...(isProtected ? { conflict: "removed" as const } : {}),
          reason: isProtected
            ? `${model} is no longer in the schema; its unprotected routes are removed and ${protectedRoutes.join(", ")} kept.`
            : `${model} is no longer in the schema and its routes are not protected.`,
        });
      }
      // Only ever deleted when empty, so a folder still holding a protected file stays.
      removableFolders.push(...routeFolders(model, api));
      if (isProtected) wiredModels.push(model);
      continue;
    }

    wiredModels.push(model);
    for (const file of modelFiles) {
      files.push(file.protected ? kept(file) : { path: file.path, model, route: file.route, action: "write", protected: false });
    }

    if (!previous.has(model)) {
      // New in the schema. A protected identifier can only already have files if the developer
      // wrote them by hand; those are never overwritten.
      const occupied = modelFiles.some((file) => file.protected && exists(file.path));
      if (fullyProtected) {
        routes.push({
          model,
          action: "preserve",
          protectedRoutes,
          ...(occupied ? { conflict: "target-exists" as const } : {}),
          reason: `${model} is new, but its routes are protected, so nothing is generated for them.`,
        });
      } else {
        routes.push({
          model,
          action: "create",
          protectedRoutes,
          ...(occupied ? { conflict: "target-exists" as const } : {}),
          reason: isProtected ? `${model} is new; ${protectedRoutes.join(", ")} stay as they are.` : `${model} is new in the schema.`,
        });
      }
      continue;
    }

    const modelChanged = changed.has(model);
    if (fullyProtected) {
      routes.push({
        model,
        action: "preserve",
        protectedRoutes,
        ...(modelChanged ? { conflict: "changed" as const } : {}),
        reason: modelChanged
          ? `${model} changed in the schema, but its routes are protected, so they were kept as they are.`
          : `${model}'s routes are protected.`,
      });
    } else {
      routes.push({
        model,
        action: modelChanged ? "update" : "unchanged",
        protectedRoutes,
        ...(modelChanged && isProtected ? { conflict: "changed" as const } : {}),
        reason: modelChanged
          ? isProtected
            ? `${model} changed; its unprotected routes are regenerated and ${protectedRoutes.join(", ")} kept.`
            : `${model} changed in the schema.`
          : `${model} did not change.`,
      });
    }
  }

  // The shared tRPC router imports every wired model's handler file. A protected handler is never
  // written, so if it doesn't exist the router would import a missing file: block instead.
  const blockingIssues: string[] = [];
  const missingHandlers = new Set<string>();
  if (api === "trpc") {
    for (const model of wiredModels) {
      const handler = files.find((file) => file.model === model && file.protected && !exists(file.path));
      if (!handler) continue;
      missingHandlers.add(model);
      const ids = routes.find((route) => route.model === model)?.protectedRoutes.join(", ") ?? model;
      blockingIssues.push(
        `Protected route "${ids}" has no handler at ${handler.path}, so the tRPC router can't import it. ` +
          `Create that file, or remove the route from PANEL.config.routes.protected so it can be generated.`,
      );
    }
  }

  return {
    routes,
    files,
    removableFolders,
    wiredModels: wiredModels.filter((model) => !missingHandlers.has(model)),
    unmatchedProtectedRoutes: input.protectedRoutes.filter((id) => !matched.has(id)).sort(compareText),
    blockingIssues,
  };
}
