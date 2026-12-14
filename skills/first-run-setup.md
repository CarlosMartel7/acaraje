# First-run setup

**Use this skill when** preparing `acaraje-design.json` for a project's first `npx acaraje init`,
on its own or as stage 1 of [`run-acaraje.md`](run-acaraje.md).

You inspect the project, explain the installation choices that apply to it, and propose a design.
Nothing is written before the developer approves it. The result is an `acaraje-design.json` that
`npx acaraje init` can install from. The README's "The design file" section documents every key.

## What must stay true

1. **Nothing is written before the developer approves the design.** That includes
   `npx acaraje design --init`, which writes the file as soon as it runs.
2. **Existing settings are kept.** An existing `acaraje-design.json` is changed, never replaced:
   values the developer set stay unless they agree to change them.
3. **No secrets in the design.** Credentials, storage keys and database URLs stay in `.env`. The
   CLI rejects keys that look like secrets (`password`, `token`, `secret`, ...), apart from the
   Better Auth field names under `AUTH.config.models.<model>.fields`.
4. **Only keys the installed version accepts.** The file is strict: an unknown section or key
   stops `init`. When you aren't sure a key exists in the installed version (such as `GRAPH` or
   `PANEL.config.whiteboard`), check that version's README before using it.
5. **The schema and the database stay as they are**, unless
   [`configure-better-auth.md`](configure-better-auth.md) agreed a change with the developer.

## Steps

### 1. Inspect the project

1. **The schema.** Find `schema.prisma` or `schema.sql`, by default in `prisma/` or `database/`.
   For Prisma, read the datasource provider: only `postgresql`, `mysql` and `sqlite` are
   supported. For SQL, find out which of those three databases the schema is for; ask if the
   schema doesn't make it clear.
2. **An existing design.** Read `acaraje-design.json` if there is one, and note anything the
   current version would reject.
3. **An existing panel.** If `lib/parsed-schema.ts` exists, a panel was already generated: this
   isn't a first run. Stop and say so (see [`run-acaraje.md`](run-acaraje.md), step 1).
4. **Files `init` writes over.** `init` generates the panel in place. It writes `package.json`,
   `.env`, `.env.example`, `tsconfig.json`, `next.config.js`, `tailwind.config.js`,
   `postcss.config.js`, `vitest.config.mts`, `instrumentation.ts`, `global.d.ts`, `proxy.ts` and,
   with Docker, `docker-compose.yml`, and fills `app/`, `components/`, `lib/`, `query/` and
   `scripts/` (and `server/` with tRPC). List the ones that already exist. With the `.env`
   account, `.env` is replaced entirely and its `DATABASE_URL` becomes a local default; Better
   Auth keeps `DATABASE_URL`, `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` from an existing `.env`.
   If the folder holds another application, recommend installing the panel in a folder of its
   own that holds only the schema, or at least committing first so the developer can compare.
5. **The installed version.** Run `npx acaraje --help` to see the commands it offers.

### 2. Explain the choices and propose a design

Go through each choice that applies, with a recommendation for this project:

| Choice | Key | What to explain |
|---|---|---|
| Panel name | `PANEL.config.name` | Names the route folder: "School Admin" mounts the panel at `app/school-admin/`. Up to 15 characters, with at least one letter or digit. Default `Acaraje`. |
| Schema and adapter | `DATABASE.config.orm`, `DATABASE.config.provider`, `DATABASE.config.schemaPath` | `prisma`, or `pure-sql` (Kysely), which also needs the provider. The schema folder starts with `/`. |
| API layer | `PANEL.config.api` | `rest` (route handlers) or `trpc`. The pages are the same; only what serves them differs. |
| Authentication | `AUTH.config.mode` | `env`: one admin account in `.env`. `better-auth`: accounts in the project's own tables, for new projects. If chosen, follow [`configure-better-auth.md`](configure-better-auth.md). |
| Storage | `STORAGE.config.provider`, `STORAGE.config.access` | `minio`, `gcs` or `vercel-blob`. Every panel has Drive. `access` (`private` or `public`) only applies to Vercel Blob and must match the store. |
| Docker | `PANEL.config.docker` | Writes a `docker-compose.yml` with fixed, well-known local credentials, for development only. |
| Whiteboard | `PANEL.config.whiteboard` | Only if the version supports it (`npx acaraje --help` lists `whiteboard`). A development-only dashboard sketchpad; production builds answer 404 for it. |
| Protected routes | `PANEL.config.routes.protected` | Empty on a first run. Later, routes the developer customizes are listed here so `npx acaraje update-schema` never overwrites them. |
| Field mappings | `FIELDS.config.mappings` | Left to [`field-mapping.md`](field-mapping.md), after installation, unless the developer already knows which fields need a file or color picker. |
| Graphs | `GRAPH.config.graphs` | Optional. See [Generate Graph/Tree](#generate-graphtree) below. |

Then show the complete file you propose (for an existing file, what changes) and wait for the
developer to approve it or ask for changes.

### 3. Optional parts

- If the developer wants graphs, follow [Generate Graph/Tree](#generate-graphtree) and add the
  graphs they confirm.
- If the developer chose Better Auth, follow [`configure-better-auth.md`](configure-better-auth.md)
  and honor its approval step. Its `AUTH` section becomes part of the design.

### 4. Write the design

Once the developer approves, write `acaraje-design.json` in the project root. No command checks
the file on its own: `npx acaraje init` checks it, against the schema too, and lists every
problem before it generates anything. So re-read the file against the rules in this guide and
the README before you hand over.

The design is ready for stage 2 of [`run-acaraje.md`](run-acaraje.md).

## Generate Graph/Tree

The Graph page shows records of one model as nodes and their relationships to records of the same
model as arrows, optionally grouped by a related model.

1. **Find candidate relationships.** Look for relations from a model to itself: prerequisites,
   parent and child (`parentId`), dependencies, replacements, or a join table linking two records
   of the same model. A relation to another model can't be an edge; it can be the group (such as
   the program a subject belongs to).
2. **Check the root model.** It needs a single primary key named `id`: `String`, `Int` or
   `BigInt` in Prisma, a text or integer column in SQL. The group model needs the same.
3. **Choose what a node shows.** `node.titleField` names the node, and search matches it when it
   is text. `node.detailFields` (up to 12) show in the details. `layout.columnField` (such as a
   semester) arranges nodes in columns; leave `layout` out for an automatic layout. A field shown
   on a node must be a plain value: not a list, a Prisma relation field, JSON, binary data, or a
   field whose name looks like a credential (`password`, `secret`, `token`, `...hash`).
4. **Name the relations as the schema does.**
   - Prisma: the relation field on the model (`needs`). Its other side must be exactly one field
     with the same `@relation` name.
   - SQL: a foreign-key column (`parentId`), a reverse path (`incoming:Subject.parentId`), or a
     join table (`via:Prerequisite.subjectId.neededId`, both columns declared foreign keys). A
     group through a join table works the same way (`via:Membership.subjectId.formationId`).
   - Each graph has 1 to 8 edges, each with an `outgoingLabel` and an `incomingLabel`. An edge
     points from a record to the related record; `"direction": "incoming"` reverses it.
5. **Optional Dial.** `dial` with `categoryField`, `levelField` and optional `sectors` (unique
   values, `#RRGGBB` colors) adds a radial view next to the tree.
6. **Explain each graph** in the developer's words: what a node is, what an arrow means, what a
   group is, and an example from their data. Get their confirmation before adding the entry.

Each entry has an `id` (lowercase letters, digits and hyphens), a `label`, the `model`, and the
parts above; up to 20 graphs. Better Auth's models can't be graphed. The README's "Graph / Tree
Editor" section has a complete example and the optional `limits`.
