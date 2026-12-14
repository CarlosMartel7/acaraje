# Generate a Whiteboard

**Use this skill when** asked to propose dashboards for an Acaraje panel from its schema, or to
draft them in a Whiteboard for the developer to review.

You read the schema, propose dashboards, and **wait for the developer's approval**. Only then do
you write the approved dashboards as Whiteboard preview pages. Preview pages are drafts: they
render catalog components with generic sample data, and their notes describe the queries that
the final dashboards will need. Turning them into real dashboards is a separate step (see
[`whiteboard-to-dashboard.md`](whiteboard-to-dashboard.md)).

## What must stay true

1. **Nothing is written before the developer approves the proposal.** That includes the
   Whiteboard instance itself.
2. **Only the Whiteboard instance changes.** Don't touch the schema, the database, or project
   code outside `app/<panel>/<instance>/`. Never replace an existing page folder in it.
3. **Preview pages use only the catalog and samples.** They import from the instance's
   `_components/`, use the pieces and variants listed in `_components/pieces.ts`, and contain
   sample data, never real records or queries.

## Steps

### 1. Read the schema

1. Read `acaraje-design.json`: `PANEL.config.name` gives the panel's folder under `app/` (the name
   in lowercase with hyphens, such as `app/school-admin/`), and `DATABASE.config.orm` says where the
   schema is: `prisma/schema.prisma` for `prisma`, and `database/schema.sql` for `pure-sql`.
2. Read the schema. Note the models, their relations, and the fields a dashboard can measure:
   dates and timestamps (trends, periods), statuses and enums (breakdowns, funnels), numeric
   fields (sums, averages, distributions), and foreign keys (counts per related record, rankings).
3. Run `npx acaraje component list` to see the components that this version can use.

### 2. Propose the dashboards

Propose a small number of dashboards, each answering one question that the people using this
panel would ask, for example: "How is enrollment developing?" For each dashboard, explain:

- **What it is for**, in one sentence.
- **Each card:** the catalog component (by its ID, such as `metric-card` or `bar-chart`) and its
  variant; what it shows; which models and fields it reads; and how the data is grouped,
  filtered, or compared (for example, "students per subject, distinct, last completed term" or
  "this month vs. last month").
- **Its layout**, in words: what comes first and what sits side by side.

Choose components by what the data is for:

| Data | Component |
|---|---|
| One headline number, maybe with a change | `metric-card` |
| A number with the trend behind it | `trend-card`, or the `metrics-trend-block` for several numbers |
| Change over time | `line-chart` or `area-chart` (stacked parts of a total) |
| Comparing categories, or a ranking | `bar-chart` |
| Parts of a whole, with few parts | `pie-chart` (its donut variant shows the total) |
| Ordered stages that lose items | `funnel-chart` |
| The relation between two measures | `scatter-chart` |
| Recent events | `activity-feed` |
| A chart with its exact values | `chart-table-block` |

Prefer two charts side by side over one chart with two scales. Point out metrics whose definition
the developer should settle, such as what counts as "active" or which date a period counts from.

Then **stop and wait**. Change the proposal as the developer asks, and go on only once they
approve it.

### 3. Choose the Whiteboard instance

Use the instance the developer names. Otherwise, run `npx acaraje whiteboard add`: it creates the
first free instance folder (`whiteboard`, `whiteboard-1`, …) without touching existing ones, and
prints the instance's URL.

### 4. Write one preview page per dashboard

For each approved dashboard, create `app/<panel>/<instance>/<page>/page.tsx`. `<page>` is a route
name in lowercase letters, digits, and single hyphens, such as `enrollment-overview`. Choose
another name if that folder exists.

Write the page exactly as the Whiteboard's **Export to Project** would. The instance's
`_components/export.ts` is the reference (`exportPage`, `sectionClasses`, `GRID_CLASSES`), and
`_components/pieces.ts` lists every piece with its `componentName`, its `module`, its editable
`fields`, its `variants`, its `defaults` (text), its `samples` (props), and its suggested `size`
and `minSize`. In short:

- **Header comment:** the same comment the exporter writes. Its
  `npx acaraje component add <id...>` line lists the IDs of the pieces the page uses, in reading
  order.
- **Imports:** each piece's `componentName` from `../_components/<module>`.
- **Sample data:** the piece's `samples` merged with the props of its chosen variant (the
  variant wins). Keep the generic labels (`Entry 1`, `Series 1`, `Stage 1`). Put each array or
  object in a constant typed by the prop it feeds, such as
  `const studentsBySubjectData: ComponentProps<typeof PieChartCard>["data"] = [...]`, with
  `import type { ComponentProps } from "react";`.
- **Text:** set the piece's fields (`title`, `description`, and so on) to English titles for this
  dashboard.
- **Layout:** the page's `<div>` uses `GRID_CLASSES`. Each piece is a `<section>` whose class names
  are `sectionClasses` for its place on the 8-column grid. A piece's height in pixels is
  `rows × 96 + (rows − 1) × 16`. Pieces may not overlap. No piece may be smaller than its
  `minSize` or extend past column 8.
- **Notes:** above each piece, put a `/* … */` comment that describes the query it needs: the
  models and fields, the grouping, the filters, the period, and any definition the developer
  settled. Never put `*/` inside a note.

### 5. Verify, then hand over

1. Run `npx tsc --noEmit` and fix every error in the pages you wrote.
2. While `npm run dev` runs, open each page at `/<panel>/<instance>/<page>` and check that every
   piece renders and fits its section.

Tell the developer the URL of each preview page, and which metric definitions are still open.
The editor at `/<panel>/<instance>` can't open an exported page again, so they can change a page
by editing its `page.tsx`, or by composing a new layout in the editor and exporting it under a new
name. Once they're happy with the pages, they can turn them into real dashboards with
[`whiteboard-to-dashboard.md`](whiteboard-to-dashboard.md).
