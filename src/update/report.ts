import { UpdateConfig } from "./config";
import { UpdatePlan } from "./plan";
import { RouteDecision } from "./routes";
import { SchemaChange } from "./schema-diff";

// The human-readable impact of an update. dry-run.txt holds the full report; the terminal gets a
// short summary. Neither is ever read back as an execution plan: every run recomputes the plan.
export const DRY_RUN_FILE = "dry-run.txt";
export const OLD_DRY_RUN_FILE = "old-dry-run.txt";

export const DRY_RUN_COMMAND = "npx acaraje update-schema --dry-run";
export const UPDATE_COMMAND = "npx acaraje update-schema";

// What the report says about the database. Filled in by the migration coordinator; without it
// the report only states whether the schema change needs the database to follow.
export type MigrationSummary = {
  required: boolean;
  lines: string[];
};

export type ImpactReport = {
  // The complete report written to dry-run.txt.
  full: string;
  // A few lines for the terminal.
  summary: string;
  hasErrors: boolean;
  hasChanges: boolean;
};

const CONFLICT_TEXT: Record<NonNullable<RouteDecision["conflict"]>, string> = {
  changed: "its model changed in the schema",
  removed: "its model was removed from the schema",
  "target-exists": "files already exist where the new route would be generated",
};

function section(title: string, lines: string[], empty = "None."): string {
  return [title, "-".repeat(title.length), ...(lines.length ? lines : [empty])].join("\n");
}

const bullet = (text: string) => `- ${text}`;

function changeLine(change: SchemaChange): string {
  return bullet(`[${change.severity}] ${change.message}`);
}

function routeLine(route: RouteDecision): string {
  const kept = route.protectedRoutes.length ? ` (protected: ${route.protectedRoutes.join(", ")})` : "";
  return bullet(`${route.model}${kept}: ${route.reason}`);
}

export function defaultMigrationSummary(plan: UpdatePlan): MigrationSummary {
  const required = plan.changeSet.changes.length > 0;
  return {
    required,
    lines: required
      ? [bullet("The schema changed, so the database must be migrated to match it before the panel is updated.")]
      : [bullet("No schema changes, so no migration is needed.")],
  };
}

function nextCommand(hasErrors: boolean, hasChanges: boolean): string {
  if (hasErrors) return `Fix the errors above, then run \`${DRY_RUN_COMMAND}\` again.`;
  if (hasChanges) return `Review this report, then run \`${UPDATE_COMMAND}\`.`;
  return "Nothing to update: the panel already matches the schema.";
}

export function buildImpactReport(
  config: UpdateConfig,
  plan: UpdatePlan,
  migration: MigrationSummary = defaultMigrationSummary(plan),
): ImpactReport {
  const { changeSet, routes } = plan;
  const byAction = (action: RouteDecision["action"]) => routes.routes.filter((route) => route.action === action);
  const conflicts = routes.routes.filter((route) => route.conflict);
  const preserved = routes.routes.filter((route) => route.protectedRoutes.length > 0);
  const writes = routes.files.filter((file) => file.action === "write" && byModelAction(routes.routes, file.model) !== "unchanged");
  const removals = routes.files.filter((file) => file.action === "remove");
  const kept = routes.files.filter((file) => file.action === "keep");

  const hasErrors = changeSet.hasErrors || routes.blockingIssues.length > 0;
  const hasChanges = changeSet.changes.length > 0 || byAction("create").length > 0 || byAction("remove").length > 0;

  const warnings = [
    ...routes.blockingIssues.map((issue) => bullet(`[error] ${issue}`)),
    ...changeSet.changes.filter((change) => change.severity !== "info").map(changeLine),
    ...routes.unmatchedProtectedRoutes.map((id) =>
      bullet(`[warning] Protected route "${id}" matches no generated route; check PANEL.config.routes.protected for a typo.`),
    ),
  ];

  const full = [
    "Acaraje update-schema dry run",
    "=============================",
    "",
    "This report is for you to read. `npx acaraje update-schema` never reads it: it recalculates",
    "everything from the project's current state when it runs.",
    "",
    // Project-relative, so the report reads the same on every machine.
    `Schema: ${config.design.DATABASE.config.schemaPath}/${config.orm === "prisma" ? "schema.prisma" : "schema.sql"}`,
    `ORM: ${config.orm}${config.sqlDialect ? ` (${config.sqlDialect})` : ""} | API layer: ${config.api}`,
    `Protected routes: ${config.protectedRoutes.length ? config.protectedRoutes.join(", ") : "none"}`,
    "",
    section("Detected schema changes", changeSet.changes.map(changeLine), "None: the panel already matches the schema."),
    "",
    section("Routes to create", byAction("create").map(routeLine)),
    "",
    section("Routes to update", byAction("update").map(routeLine)),
    "",
    section("Routes to remove", byAction("remove").map(routeLine)),
    "",
    section("Protected routes preserved", preserved.map(routeLine)),
    "",
    section(
      "Protected route conflicts",
      conflicts.map((route) =>
        bullet(
          `${route.model}: ${CONFLICT_TEXT[route.conflict!]}; the protected files are left untouched.` +
            (route.conflict === "removed" ? "" : ` update-schema offers an updated copy in acaraje-update-conflict/${route.model} if its generated code differs.`),
        ),
      ),
    ),
    "",
    section("Affected files", [
      ...writes.map((file) => bullet(`write  ${file.path}`)),
      ...removals.map((file) => bullet(`remove ${file.path}`)),
      ...kept.filter((file) => file.protected).map((file) => bullet(`keep   ${file.path} (protected)`)),
      ...(hasChanges ? [bullet("write  lib/parsed-schema.ts and the other schema-derived files")] : []),
    ]),
    "",
    section("Migration requirements", migration.lines),
    "",
    section("Warnings", warnings),
    "",
    section("Next command", [nextCommand(hasErrors, hasChanges)]),
    "",
  ].join("\n");

  const count = (label: string, n: number) => (n ? [`${n} ${label}`] : []);
  const routeCounts = [
    ...count("to create", byAction("create").length),
    ...count("to update", byAction("update").length),
    ...count("to remove", byAction("remove").length),
    ...count("protected", preserved.length),
    ...count(conflicts.length === 1 ? "conflict" : "conflicts", conflicts.length),
  ];
  const errorCount = changeSet.changes.filter((change) => change.severity === "error").length + routes.blockingIssues.length;
  const summary = hasChanges
    ? [
        `${changeSet.changes.length} schema change${changeSet.changes.length === 1 ? "" : "s"}${errorCount ? ` (${errorCount} blocking)` : ""}.`,
        `Routes: ${routeCounts.join(", ") || "no route changes"}.`,
        ...(migration.required ? ["A database migration is required."] : []),
        ...(warnings.length ? [`${warnings.length} warning${warnings.length === 1 ? "" : "s"}.`] : []),
      ].join("\n")
    : "The panel already matches the schema.";

  return { full, summary, hasErrors, hasChanges };
}

function byModelAction(routes: RouteDecision[], model: string): RouteDecision["action"] | undefined {
  return routes.find((route) => route.model === model)?.action;
}

// One line per kind of route change, naming the routes: printed before a real update proceeds so
// destructive removals are visible even when the dry run was skipped.
export function affectedRouteLines(plan: UpdatePlan): string[] {
  const names = (action: RouteDecision["action"]) =>
    plan.routes.routes.filter((route) => route.action === action).map((route) => route.model);
  const kept = plan.routes.routes.filter((route) => route.protectedRoutes.length).flatMap((route) => route.protectedRoutes);
  return [
    ["Create", names("create")],
    ["Update", names("update")],
    ["Remove", names("remove")],
    ["Keep (protected)", kept],
  ]
    .filter(([, list]) => list.length)
    .map(([label, list]) => `${label}: ${(list as string[]).join(", ")}`);
}
