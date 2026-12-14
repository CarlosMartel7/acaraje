# Whiteboard to dashboard

**Use this skill when** asked to turn the pages exported from an Acaraje Whiteboard into real
dashboards: pages in the project that show the panel's own data.

A Whiteboard instance is a development-only folder, `app/<panel>/<instance>/` (`whiteboard`,
`whiteboard-1`, …). Each page exported from its editor is `app/<panel>/<instance>/<page>/page.tsx`:
a layout of catalog components with sample data. The dashboards you build replace the samples
with real data and live outside the instance, so the developer can delete it afterwards.

## What must stay true

1. **Nothing you write imports from a Whiteboard instance.** The final pages import the components
   that `npx acaraje component add` installs under `components/acaraje/`, never the preview
   copies in the instance's `_components/`.
2. **You never delete, move, or edit the Whiteboard instance.** Deleting it is the developer's call.
3. **Data stays behind the panel's authorization.** Use the panel's own protections (see step 4),
   and never add a route, procedure, or page outside them.
4. **The schema stays the developer's.** Don't add tables, columns, or views to it in order to
   make a dashboard possible; ask instead.

## Steps

### 1. Find the source and the destinations

1. Read `acaraje-design.json`. You need `PANEL.config.name` (the panel's route folder under
   `app/` is that name in lowercase with hyphens, such as `app/school-admin/`),
   `PANEL.config.api` (`rest` or `trpc`), and `DATABASE.config.orm` (`prisma` or `pure-sql`).
2. Ask the developer which Whiteboard instance to use, unless they already named it. List the
   folders under `app/<panel>/` that contain `_components/pieces.ts` to show the choices.
3. Read every exported page in that instance: each `<page>/page.tsx`, but not the instance's own
   `page.tsx` (the editor) or `_components/`.
4. Ask where each dashboard goes, unless the developer already said. Suggest a route under the
   panel, such as `app/<panel>/<page>/page.tsx`. Ask, too, whether it should appear in the
   sidebar. Never reuse a route that already exists.

### 2. Understand each page

From each exported page, write down for every `<section>` the component, its variant, the
visible text, and its agent note (the `/* … */` comment just above it). The header comment
names the `npx acaraje component add` command the page needs.

Then decide, from the schema (`prisma/schema.prisma` or `database/schema.sql`) and the notes,
which query feeds each piece. **Ask the developer before writing a query whenever a metric's
definition would change the result**, for example: which date a period is counted from,
whether to count distinct records, whether to include deleted or inactive rows, or which
status means "active". Don't ask about what the note or the schema already settles.

### 3. Install the components

Run the `npx acaraje component add <id...>` command from the page header, for every page. Then
run `npm install` if the command reports dependencies it added to `package.json`. It never
replaces a file the developer edited: when it reports a conflict, read the existing file and use
it as it is, or ask the developer.

### 4. Fetch the data

Put each dashboard's queries in one server-only module, such as
`lib/dashboards/<dashboard>.ts`. It should export one async function that returns exactly the
props the page needs. Use the database client the panel already has:

- `DATABASE.config.orm` `prisma`: `prisma` from `@/lib/prisma`.
- `DATABASE.config.orm` `pure-sql`: the Kysely `db` from `@/lib/db`, using `sql` for aggregates.

Aggregate in the database (count, sum, group by), not by loading rows into JavaScript.
Convert driver results to plain numbers and strings (counts can arrive as strings or bigints).

Then choose how the page reads it:

- **A server component (default).** The page is an `async` component under `app/<panel>/`, and
  calls the module directly. Export `const dynamic = "force-dynamic"` so it reads the database on
  every request. The panel's `proxy.ts` already requires a signed-in session for every page under
  `/<panel>/`, so no API route is needed.
- **Client-side data, when the page needs it** (for example, filters that refetch). Follow the
  panel's API layer:
  - `rest`: add `app/api/<dashboard>/route.ts`. Each handler starts with
    `const auth = await requireAuthResponse(); if (auth.error) return auth.error;` from
    `@/lib/auth/require-auth`, like the generated routes under `app/api/`.
  - `trpc`: add a router in `server/trpc/routers/<dashboard>.ts` built from `protectedProcedure`
    in `@/server/trpc/init`, and register it in `appRouter` in `server/trpc/root.ts`.

### 5. Write the dashboard pages

Start from the exported page and keep its layout: the grid's class names and each `<section>`'s
class names (the desktop position and height and the mobile stacking).

- Import each component from `@/components/acaraje/<file>` instead of `../_components/<file>`.
- Replace each sample constant with the real data. Keep the props the developer chose (titles,
  descriptions, variants) unless the real data needs different labels.
- Delete the agent notes and the header comment once they are addressed.
- Name the page component after the dashboard, such as `EnrollmentOverviewPage`.
- Show empty data as the component's own empty state: pass an empty array, never sample values.

### 6. Add loading states

Add a `loading.tsx` next to each page with the same grid and sections. Every chart and card
has a `loading` prop: render it with its title, empty data, and `loading`. Blocks have none: in
their sections, put a `Skeleton` from `@/components/ui/skeleton` that fills the section.

### 7. Add navigation, if asked

Add a `NavLink` for the dashboard in `components/sidebar.tsx`, next to the existing ones, and
use `acarajePath("/<route>")` from `@/lib/acaraje-routes` for its `href`. Whiteboard routes
never go in the sidebar.

### 8. Verify, then stop

1. Run `npx tsc --noEmit` and fix every error in the files you wrote.
2. Check that the dashboard works without the Whiteboard: search the files you wrote for the
   instance's folder name and for `_components`, and remove every import from them. Then run
   `npm run build` and confirm that it succeeds and lists the new routes.
3. If the panel's database is available, open each dashboard in `npm run dev` and compare a few
   numbers with a direct query.

Then **stop**. Tell the developer which pages, modules, routes, and sidebar entries you added,
and which metric definitions you chose. Tell them that the Whiteboard instance
`app/<panel>/<instance>/` is no longer needed by the dashboards, and that they can delete the
folder themselves once they no longer want its drafts. Don't delete it for them.
