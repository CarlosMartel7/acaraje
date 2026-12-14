/**
 * The Component Registry handoff end to end, with the Enrollment Overview of a school panel:
 *
 *   1. `whiteboard add` creates an instance in a generated pure-SQL (SQLite) panel;
 *   2. the school layout is composed and exported as <instance>/page-1/page.tsx;
 *   3. `component add` installs the pieces the export names;
 *   4. the developer writes the final dashboard in project code: a query module over the panel's
 *      own database client, a page that keeps the exported layout but imports the installed
 *      components, a loading state, and a sidebar entry;
 *   5. the Whiteboard folder is removed, and `update-schema` applies a schema change.
 *
 * The final page type-checks and renders the intended metrics from a real SQLite database after
 * every step, and the update leaves the project-owned files and navigation as they were.
 */
import fs from "fs";
import path from "path";

import { loadCatalog } from "../src/registry/catalog";
import { installComplete, installEntries } from "../src/registry/install";
import { generateComponents } from "../src/steps/generate-components";
import { addWhiteboard } from "../src/whiteboard/add";
import writePackageJson from "../templates/config/package.json";
import type { Node } from "./helpers/component-harness";
import { cleanupProjects, exists, generatedProject, read, writeSchema } from "./helpers/generated-project";
import { findAll, hostModule, loadRegistryModule, render, textOf } from "./helpers/registry-render";
import { typeCheckReact } from "./helpers/registry-type-check";
import { runCommand } from "./helpers/run-command";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

// update-schema's database and catalog commands run through child_process; here they all succeed.
jest.mock("child_process", () => {
  const actual = jest.requireActual("child_process");
  return { ...actual, execSync: jest.fn(), spawnSync: jest.fn(() => ({ status: 0, stdout: "", stderr: "" })) };
});

jest.setTimeout(180000);
afterAll(cleanupProjects);

const SCHOOL_SQL = `CREATE TABLE "Student" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL
);

CREATE TABLE "Subject" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL UNIQUE
);

CREATE TABLE "Enrollment" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "studentId" INTEGER NOT NULL REFERENCES "Student"("id"),
  "subjectId" INTEGER NOT NULL REFERENCES "Subject"("id"),
  "enrolledAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`;

// The developer's later schema change: students get an email.
const UPDATED_SQL = SCHOOL_SQL.replace('"name" TEXT NOT NULL\n);', '"name" TEXT NOT NULL,\n  "email" TEXT\n);');

const PANEL = "app/acaraje";
const FINAL_ROUTE = `${PANEL}/enrollment-overview`;

// The Enrollment Overview as composed in the Whiteboard: three pieces side by side, three rows tall.
const SCHOOL_BOARD = {
  placements: [
    {
      key: "piece-1", pieceId: "metric-card", variantId: "number", column: 0, row: 0, columns: 2, rows: 3,
      fields: { title: "Total Students", description: "Students with at least one enrollment", changeLabel: "this month" },
      note: "Count distinct students in Enrollment; compare with the count before this month.",
    },
    {
      key: "piece-2", pieceId: "pie-chart", variantId: "donut", column: 2, row: 0, columns: 3, rows: 3,
      fields: { title: "Students by Subject", description: "Distinct students per subject" },
      note: "Count distinct students per subject, largest first.",
    },
    {
      key: "piece-3", pieceId: "trend-card", variantId: "total-and-line", column: 5, row: 0, columns: 3, rows: 3,
      fields: { title: "Enrollment Trend", description: "New enrollments per month", changeLabel: "vs. last month" },
      note: "Enrollments per calendar month over the last six months; the total is this month's.",
    },
  ],
};

// ---- What the developer (or their agent) writes in project code --------------------------------

const QUERIES = `import { sql } from "kysely";

import { db } from "@/lib/db";

export interface EnrollmentOverview {
  totalStudents: number;
  studentsChange?: number;
  studentsBySubject: { label: string; value: number }[];
  monthly: { label: string; enrollments: number }[];
  thisMonth: number;
  monthChange?: number;
}

const MONTH_LABEL = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });

/** "2026-07" for a date's UTC calendar month, \`offset\` months later. */
function monthKey(date: Date, offset = 0): string {
  const month = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));
  return month.toISOString().slice(0, 7);
}

function percentChange(current: number, previous: number): number | undefined {
  return previous === 0 ? undefined : Math.round(((current - previous) / previous) * 1000) / 10;
}

const distinctStudents = sql<number>\`count(distinct "Enrollment"."studentId")\`;

export async function getEnrollmentOverview(now: Date = new Date()): Promise<EnrollmentOverview> {
  const months = [-5, -4, -3, -2, -1, 0].map((offset) => monthKey(now, offset));
  const thisMonthStart = months[5] + "-01";
  const nextMonthStart = monthKey(now, 1) + "-01";

  const [students, studentsBefore, bySubject, perMonth] = await Promise.all([
    db.selectFrom("Enrollment").select(distinctStudents.as("count")).executeTakeFirstOrThrow(),
    db.selectFrom("Enrollment").where("enrolledAt", "<", thisMonthStart).select(distinctStudents.as("count")).executeTakeFirstOrThrow(),
    db
      .selectFrom("Enrollment")
      .innerJoin("Subject", "Subject.id", "Enrollment.subjectId")
      .select(["Subject.name as label", distinctStudents.as("value")])
      .groupBy("Subject.name")
      .orderBy("value", "desc")
      .orderBy("Subject.name")
      .execute(),
    db
      .selectFrom("Enrollment")
      .where("enrolledAt", ">=", months[0] + "-01")
      .where("enrolledAt", "<", nextMonthStart)
      .select([sql<string>\`substr("enrolledAt", 1, 7)\`.as("month"), sql<number>\`count(*)\`.as("count")])
      .groupBy("month")
      .execute(),
  ]);

  const counts = new Map(perMonth.map((row) => [row.month, Number(row.count)]));
  const monthly = months.map((month) => ({
    label: MONTH_LABEL.format(new Date(month + "-01T00:00:00Z")),
    enrollments: counts.get(month) ?? 0,
  }));
  const thisMonth = monthly[5].enrollments;
  return {
    totalStudents: Number(students.count),
    studentsChange: percentChange(Number(students.count), Number(studentsBefore.count)),
    studentsBySubject: bySubject.map((row) => ({ label: row.label, value: Number(row.value) })),
    monthly,
    thisMonth,
    monthChange: percentChange(thisMonth, monthly[4].enrollments),
  };
}
`;

// The exported layout, with the installed components and real data in place of the samples.
const GRID = "grid grid-cols-1 gap-[16px] p-6 lg:grid-cols-8 lg:auto-rows-[96px]";
const SECTIONS = [
  "h-[320px] min-h-0 overflow-hidden lg:col-start-1 lg:col-span-2 lg:row-start-1 lg:row-span-3 lg:h-auto",
  "h-[320px] min-h-0 overflow-hidden lg:col-start-3 lg:col-span-3 lg:row-start-1 lg:row-span-3 lg:h-auto",
  "h-[320px] min-h-0 overflow-hidden lg:col-start-6 lg:col-span-3 lg:row-start-1 lg:row-span-3 lg:h-auto",
];

const FINAL_PAGE = `import { MetricCard } from "@/components/acaraje/cards/metric-card";
import { TrendCard } from "@/components/acaraje/cards/trend-card";
import { PieChartCard } from "@/components/acaraje/charts/pie-chart";
import { getEnrollmentOverview } from "@/lib/dashboards/enrollment-overview";

// Read on every request: the numbers follow the database.
export const dynamic = "force-dynamic";

export default async function EnrollmentOverviewPage() {
  const overview = await getEnrollmentOverview();
  return (
    <div className="${GRID}">
      <section className="${SECTIONS[0]}">
        <MetricCard
          title="Total Students"
          description="Students with at least one enrollment"
          changeLabel="this month"
          value={overview.totalStudents}
          change={overview.studentsChange}
        />
      </section>
      <section className="${SECTIONS[1]}">
        <PieChartCard
          title="Students by Subject"
          description="Distinct students per subject"
          variant="donut"
          totalLabel="Students"
          data={overview.studentsBySubject}
        />
      </section>
      <section className="${SECTIONS[2]}">
        <TrendCard
          title="Enrollment Trend"
          description="New enrollments per month"
          changeLabel="vs. last month"
          total={overview.thisMonth}
          change={overview.monthChange}
          data={overview.monthly}
          series={[{ key: "enrollments", label: "Enrollments" }]}
        />
      </section>
    </div>
  );
}
`;

const FINAL_LOADING = `import { MetricCard } from "@/components/acaraje/cards/metric-card";
import { TrendCard } from "@/components/acaraje/cards/trend-card";
import { PieChartCard } from "@/components/acaraje/charts/pie-chart";

export default function Loading() {
  return (
    <div className="${GRID}">
      <section className="${SECTIONS[0]}">
        <MetricCard title="Total Students" value={0} loading />
      </section>
      <section className="${SECTIONS[1]}">
        <PieChartCard title="Students by Subject" data={[]} loading />
      </section>
      <section className="${SECTIONS[2]}">
        <TrendCard title="Enrollment Trend" total={0} data={[]} series={[]} loading />
      </section>
    </div>
  );
}
`;

const OVERVIEW_LINK = '<NavLink href={acarajePath("/dashboard")} label="Overview" icon={LayoutDashboard} pathname={pathname} />';
const DASHBOARD_LINK =
  '<NavLink href={acarajePath("/enrollment-overview")} label="Enrollment Overview" icon={LayoutDashboard} pathname={pathname} />';

// ---- Representative data ---------------------------------------------------------------------

const SUBJECTS = ["Math", "Science", "History", "Art"];

/** "YYYY-MM-DD 09:00:00" in the UTC month `offset` months from now. */
function inMonth(offset: number, day: number): string {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, day, 9));
  return date.toISOString().slice(0, 19).replace("T", " ");
}

// [student, subject, month offset]: eight students, one enrollment outside the six-month window.
const ENROLLMENTS: [number, string, number][] = [
  [6, "History", -7],
  [1, "Math", -5], [2, "Math", -5], [3, "Science", -5],
  [4, "History", -3], [1, "Science", -3],
  [5, "Math", -1], [6, "Art", -1], [2, "Science", -1],
  [7, "Math", 0], [8, "Science", 0], [3, "History", 0], [1, "Art", 0],
];

function schoolDatabase(withData = true) {
  const { db, close } = createSqliteKysely(SCHOOL_SQL);
  const seed = async () => {
    if (!withData) return;
    await db.insertInto("Subject").values(SUBJECTS.map((name) => ({ name }))).execute();
    await db.insertInto("Student").values([1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id, name: `Student ${id}` }))).execute();
    await db
      .insertInto("Enrollment")
      .values(ENROLLMENTS.map(([studentId, subject, offset]) => ({ studentId, subjectId: SUBJECTS.indexOf(subject) + 1, enrolledAt: inMonth(offset, 1) })))
      .execute();
  };
  return { db, close, seed };
}

const monthLabel = (offset: number) => {
  const now = new Date();
  return new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)));
};

// ---- The panel ---------------------------------------------------------------------------------

const dir = generatedProject({ orm: "pure-sql", schema: SCHOOL_SQL });
generateComponents("Acaraje", "rest", dir);
fs.writeFileSync(path.join(dir, "package.json"), writePackageJson("sqlite", "rest").toString());
const catalog = loadCatalog();

const write = (file: string, content: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
};

const stubs = (db: unknown) => ({
  recharts: hostModule("Cell", "Pie", "PieChart", "LineChart", "Line", "XAxis", "YAxis", "CartesianGrid", "Tooltip", "Legend", "ResponsiveContainer"),
  "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus"),
  "@/lib/utils": { cn: (...classes: unknown[]) => classes.filter(Boolean).join(" ") },
  "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
  "@/components/ui/skeleton": hostModule("Skeleton"),
  "@/lib/db": { db },
});

async function renderFinalPage(withData = true) {
  const database = schoolDatabase(withData);
  await database.seed();
  try {
    const { default: Page } = loadRegistryModule(dir, `${FINAL_ROUTE}/page.tsx`, stubs(database.db));
    const element = await Page();
    return render(() => element, {});
  } finally {
    database.close();
  }
}

const sectionsOf = (tree: Node) => findAll(tree, (e) => e.type === "section");

function expectIntendedMetrics(tree: Node) {
  const [students, subjects, trend] = sectionsOf(tree);
  // 8 distinct students, 6 of them enrolled before this month.
  expect(textOf(students)).toBe("Total Students8+33.3%this monthStudents with at least one enrollment");
  // Distinct students per subject, largest first.
  expect(findAll(subjects, (e) => e.type === "Pie")[0].props.data.map(({ label, value }: any) => ({ label, value }))).toEqual([
    { label: "Math", value: 4 },
    { label: "Science", value: 4 },
    { label: "History", value: 3 },
    { label: "Art", value: 2 },
  ]);
  // Six months, oldest first; the one older enrollment is outside the window.
  expect(findAll(trend, (e) => e.type === "LineChart")[0].props.data).toEqual(
    [3, 0, 2, 0, 3, 4].map((enrollments, index) => ({ label: monthLabel(index - 5), enrollments })),
  );
  // This month's total and its change, then the chart's accessible list of values.
  expect(textOf(trend)).toBe(
    "Enrollment TrendNew enrollments per month4+33.3%vs. last month" +
      [3, 0, 2, 0, 3, 4].map((count, index) => `${monthLabel(index - 5)}: Enrollments ${count}`).join(""),
  );
}

const DB_DECLARATION = 'import type { Kysely } from "kysely";\nexport declare const db: Kysely<any>;\n';
const typeCheckFinal = () =>
  typeCheckReact(dir, [`${FINAL_ROUTE}/*.tsx`, "lib/dashboards/*.ts"], { declarations: { "@/lib/db": DB_DECLARATION } });

// The project-owned files, compared before and after the update.
const PROJECT_FILES = () => [
  `${FINAL_ROUTE}/page.tsx`,
  `${FINAL_ROUTE}/loading.tsx`,
  "lib/dashboards/enrollment-overview.ts",
  "components/sidebar.tsx",
  ...fs.readdirSync(path.join(dir, "components/acaraje"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name))),
];

let exported = "";

test("1. whiteboard add creates the instance in the school panel", () => {
  const result = addWhiteboard(dir, catalog);
  expect(result).toMatchObject({ ok: true, instance: { folder: `${PANEL}/whiteboard`, route: "/acaraje/whiteboard" } });
});

test("2. the composed layout is exported as the instance's page-1", () => {
  const exporter = loadRegistryModule(dir, `${PANEL}/whiteboard/_components/export.ts`, stubs(undefined));
  exported = exporter.exportPage(SCHOOL_BOARD, { routeName: "page-1", whiteboardRoute: "/acaraje/whiteboard" });
  write(`${PANEL}/whiteboard/page-1/page.tsx`, exported);
  expect(exported).toContain("//   npx acaraje component add metric-card pie-chart trend-card");
  // The final page keeps the exported grid and each piece's area.
  expect(exported).toContain(`<div className="${GRID}">`);
  expect([...exported.matchAll(/<section className="([^"]+)">/g)].map((match) => match[1])).toEqual(SECTIONS);
});

test("3. component add installs the pieces the export names, outside the Whiteboard", () => {
  const ids = exported.match(/npx acaraje component add ([a-z0-9 -]+)/)![1].split(" ");
  const report = installEntries(dir, catalog, ids);
  if (!report.ok) throw new Error(report.reason);
  expect(installComplete(report)).toBe(true);
  for (const file of ["cards/metric-card.tsx", "cards/trend-card.tsx", "charts/pie-chart.tsx", "shared/dashboard-card.tsx", "lib/format.ts"]) {
    expect(exists(dir, "components/acaraje", file)).toBe(true);
  }
});

test("4. the final dashboard is project code: it type-checks and shows the intended metrics", async () => {
  write("lib/dashboards/enrollment-overview.ts", QUERIES);
  write(`${FINAL_ROUTE}/page.tsx`, FINAL_PAGE);
  write(`${FINAL_ROUTE}/loading.tsx`, FINAL_LOADING);
  const sidebar = read(dir, "components/sidebar.tsx");
  expect(sidebar).toContain(OVERVIEW_LINK);
  write("components/sidebar.tsx", sidebar.replace(OVERVIEW_LINK, `${OVERVIEW_LINK}\n          ${DASHBOARD_LINK}`));

  expect(typeCheckFinal()).toBe("");
  expectIntendedMetrics(await renderFinalPage());
});

test("4b. its loading and empty states come from the installed components", async () => {
  const { default: Loading } = loadRegistryModule(dir, `${FINAL_ROUTE}/loading.tsx`, stubs(undefined));
  const loading = render(Loading, {});
  expect(sectionsOf(loading).map((section) => findAll(section, (e) => e.type === "Skeleton").length > 0)).toEqual([true, true, true]);

  const empty = await renderFinalPage(false);
  const [students, subjects, trend] = sectionsOf(empty);
  expect(textOf(students)).toBe("Total Students0Students with at least one enrollment");
  expect(textOf(subjects)).toContain("No data to show yet.");
  // Six empty months still draw a flat trend.
  expect(findAll(trend, (e) => e.type === "LineChart")[0].props.data).toHaveLength(6);
});

test("5. removing the Whiteboard folder leaves the final dashboard working", async () => {
  fs.rmSync(path.join(dir, PANEL, "whiteboard"), { recursive: true });
  for (const file of PROJECT_FILES()) expect(read(dir, file)).not.toMatch(/whiteboard|_components/);
  expect(typeCheckFinal()).toBe("");
  expectIntendedMetrics(await renderFinalPage());
});

test("6. update-schema applies a schema change and keeps the project-owned files and navigation", async () => {
  const before = Object.fromEntries(PROJECT_FILES().map((file) => [file, read(dir, file)]));
  writeSchema(dir, "pure-sql", UPDATED_SQL);
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");

  const run = await runCommand("update-schema", dir, { confirms: [true, true] });

  expect(run.exitCodes).toEqual([]);
  expect(read(dir, "lib/parsed-schema.ts")).toContain("email");
  expect(Object.fromEntries(PROJECT_FILES().map((file) => [file, read(dir, file)]))).toEqual(before);
  expect(read(dir, "components/sidebar.tsx")).toContain(DASHBOARD_LINK);
  expect(exists(dir, PANEL, "whiteboard")).toBe(false);
  expect(typeCheckFinal()).toBe("");
  expectIntendedMetrics(await renderFinalPage());
});
