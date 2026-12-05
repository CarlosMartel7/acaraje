# Acaraje

[![npm](https://img.shields.io/npm/v/acaraje.svg)](https://www.npmjs.com/package/acaraje)

A CLI that scaffolds a full **Next.js admin panel** from a database schema you already have —
point it at a `schema.prisma` (or a raw `schema.sql`) and it generates CRUD screens, a schema
and relations viewer, a fake-data seeder, a file storage browser, and env-based auth, wired end
to end and ready to run.

> [!IMPORTANT]
> Read [Warnings and Considerations](#warnings-and-considerations) before generating the admin panel.

## Introduction

Most admin panels start the same way: you have a database, and you need CRUD screens, basic
auth, and a way to browse/upload files — none of which is interesting to write by hand for every
new project. Acaraje reads your existing schema and generates that panel for you as real,
readable source code (not a black-box runtime), using [ts-poet](https://github.com/stephenh/ts-poet)
template generators under the hood.

Two schema sources are supported:

- **Prisma** — point it at your `schema.prisma`; the datasource provider (`postgresql`, `mysql`,
  or `sqlite`) is read straight from the file.
- **Pure SQL** — point it at a raw `schema.sql` for PostgreSQL, MySQL, or SQLite; routes are
  generated against [Kysely](https://kysely.dev/) instead of Prisma.

The generated app comes with:

- A **dashboard** summarizing your schema (model/field/relation counts, field-type distribution).
- **CRUD** — a searchable, filterable, sortable table per model, plus create/edit forms with
  per-field-type inputs (relations render as a searchable picker, enums as a select, etc.).
- A **schema viewer** (models, fields, enums) and a **relations** view grouping every
  one-to-one / one-to-many / many-to-one / many-to-many relation by model.
- A **seeder** panel to generate fake data per model via `@faker-js/faker`, with per-field rules.
- A **drive** page to browse/upload/delete files against MinIO or Google Cloud Storage.
- Single-account **auth** (env-configured username/password, signed session cookie) — no user
  table, no external auth provider.

## Warnings and Considerations

**Acaraje generates a starting point, not a finished product.** What comes out of
`create-acaraje` is an editable source code meant to be a one-click tool for database manipulation in local development, and later to be adapted to your project's needs — not something to publish as-is.

A few specific things worth knowing:

- **Auth is env-based on purpose, and it's minimal.** There's no user table and no external auth   provider — a single admin account, configured entirely through `ACARAJE_ADMIN_USERNAME` /  `ACARAJE_ADMIN_PASSWORD` / `ACARAJE_AUTH_SECRET` in `.env`. That was a deliberate choice: it keeps you in full control of your own database and credentials instead of wiring a third-party identity provider into your schema for you.  **We
  strongly recommend**  replacing the current method of saving credentials with proper auth before any
  real use before exposing the panel to anyone but yourself.
- **Default/local credentials everywhere else, too.** The generated `docker-compose.yml` uses
  fixed, well-known credentials and ports for Postgres/MySQL/MinIO — fine for a local dev loop,
  not for anything shared or reachable outside your machine.
- **No authorization model beyond "logged in or not."** The CRUD, drive, and seeder routes trust
  any authenticated session completely. If your real project needs per-model permissions, field-
  level restrictions, audit logging, or soft deletes, that's on you to add — it isn't generated.

In short: use Acaraje to skip the boring part of standing up an admin panel, then treat the
result as your own codebase to secure and extend, not a managed product.

## Quickstart

### Prerequisites

- Node.js 18.18+ and npm
- A project directory that already has your schema in place:
  - Prisma mode: `<project>/prisma/schema.prisma`
  - Pure SQL mode: `<project>/database/schema.sql`
- Docker (optional — only needed if you want the generated `docker-compose.yml` for a local development environment)

### Install the CLI

Acaraje is published on [npm](https://www.npmjs.com/package/acaraje). In your directory that has
your schemas in place run:

```bash
npx acaraje init
```

The first question is whether to use your `acaraje-design.json` (see
[the design file](#the-design-file-acaraje-designjson)):

- **No** — a basic installation. You answer the prompts below.
- **Yes** — the installation is driven by `acaraje-design.json` in the current folder. Only the
  admin username and password are asked, since secrets never go in that file. If the file is
  missing or invalid, init lists every problem and stops before generating anything.

Either way, init writes the effective `acaraje-design.json` (your answers, or your file with
defaults filled in) so the installation is recorded in one place.

In a basic installation you'll be asked:

| Prompt | What it controls | Default |
| --- | --- | --- |
| Panel name | Route segment the admin UI is mounted under (`app/<name>/...`) | `Acaraje` |
| ORM | `prisma` or `pure-sql` (Kysely) | — |
| Database provider *(pure-sql only)* | `postgresql`, `mysql`, or `sqlite` | — |
| Schema location | Folder holding `schema.prisma` / `schema.sql` | `/prisma` or `/database` |
| Storage | `minio` or `gcs` | — |
| API layer | `rest` (Next.js route handlers + TanStack Query) or `trpc` (tRPC + TanStack Query) — skipped when `--api` is passed | — |
| Use Docker locally? | Whether to also write `docker-compose.yml` | — |
| Username / Password | Admin login for the generated panel | `admin` / `password` |

To pick the API layer up front instead of being asked, pass it as a flag:

```bash
npx acaraje init --api trpc
```

The choice is saved to `acaraje-design.json` in the generated project, so `acaraje update-schema`
later regenerates the same flavor. Either way the pages and components are identical — they only
import hooks from `query/hooks/*`, and only what sits behind those hooks changes:

- **`rest`** — one Next.js route handler per endpoint under `app/api/*`.
- **`trpc`** — every data endpoint (CRUD, schemas, relations, stats, seeder, drive — file uploads
  included) is a procedure under `server/trpc/routers/*`, served from a single
  `app/api/trpc/[trpc]` route. Login/logout/session stay REST in both flavors. Add your own
  routers next to the generated ones and register them in `server/trpc/root.ts`.

Acaraje then generates the app in place, runs `npm install` for you and, in Prisma mode,
`prisma generate`

**Note:** `Username` and `Password` are stored in the generated `.env` file rather than in the database, so they don't require fields that may be unnecessary for your database schema.

### The design file (`acaraje-design.json`)

`acaraje-design.json` describes an installation: which schema to read, how the panel is
generated, and which features it includes. The CLI reads it; the generated panel never reads it
at runtime. Keep it in your project root, next to `package.json`.

The file is made of UPPERCASE sections, and it is strict: an unknown section or key is an error,
so a typo can't be silently ignored.

- **Core sections** (`PANEL`, `DATABASE`) always apply, so they only have a `config` object.
- **Feature sections** (`STORAGE`, and later ones such as auditing) have `enable` and, when the
  feature owns a database table, `table` at the top level. Every other option goes under `config`.
- **No secrets.** Admin credentials, storage keys and database URLs stay in the generated `.env`.
  A key that looks like a secret (`password`, `token`, `secret`, …) is rejected.

| Section | Key | Values | Default |
| --- | --- | --- | --- |
| `PANEL` | `config.name` | Names the admin UI route (`app/<name>/...`). Up to 15 characters, with at least one letter or digit (`My Cool Panel!` becomes `my-cool-panel`) | `Acaraje` |
| `PANEL` | `config.api` | `rest` or `trpc` | `rest` |
| `PANEL` | `config.docker` | Also write `docker-compose.yml` | `false` |
| `PANEL` | `config.routes.protected` | Generated routes `acaraje update-schema` must never overwrite, modify or delete, by route identifier: a model name for all of its routes (`Product`), or one of its sub-routes (`Product/[id]`, `Product/options`) | `[]` |
| `DATABASE` *(required)* | `config.orm` | `prisma` or `pure-sql` | — |
| `DATABASE` | `config.provider` | `postgresql`, `mysql` or `sqlite`. Required for `pure-sql`, not allowed for `prisma` (Prisma reads it from your schema) | — |
| `DATABASE` | `config.schemaPath` | Folder holding the schema, starting with `/` | `/prisma` or `/database` |
| `STORAGE` | `enable` | Can be left out. If given, it must be `true`: every panel currently includes the file browser | `true` |
| `STORAGE` | `config.provider` | `minio` or `gcs` | `minio` |

#### Example `acaraje-design.json`

A complete file for a Prisma project, in the form `acaraje init` writes it:

```json
{
  "PANEL": {
    "config": {
      "name": "Backoffice",
      "api": "trpc",
      "docker": true,
      "routes": {
        "protected": []
      }
    }
  },
  "DATABASE": {
    "config": {
      "orm": "prisma",
      "schemaPath": "/prisma"
    }
  },
  "STORAGE": {
    "enable": true,
    "config": {
      "provider": "minio"
    }
  }
}
```

It mounts the admin UI at `app/backoffice/...`, uses tRPC, writes a `docker-compose.yml`, reads
`prisma/schema.prisma`, and stores files in MinIO. To use it, save it as `acaraje-design.json` in
your project root, run `npx acaraje init`, answer **Yes** to the first question, and enter the admin
username and password when asked.

You only need to write what differs from the defaults. This file is enough for a Prisma project:

```json
{
  "DATABASE": { "config": { "orm": "prisma" } }
}
```

For pure SQL, `provider` is required, and the schema folder can be changed:

```json
{
  "DATABASE": {
    "config": { "orm": "pure-sql", "provider": "postgresql", "schemaPath": "/db" }
  },
  "STORAGE": { "enable": true, "config": { "provider": "gcs" } }
}
```

#### Creating the file for an existing project

```bash
npx acaraje design --init
```

Inspects the current project (its schema folder, ORM, database provider, API layer, Docker and
storage setup) and writes an `acaraje-design.json` with those settings, without asking anything.
No routes are protected at first, and the command warns about it. It never replaces an existing
`acaraje-design.json`.

When the same setting comes from several places, the CLI uses the first one it finds: a
command-line flag (for example `--api`), then `acaraje-design.json`, then the default above.

`acaraje update-schema` requires `acaraje-design.json` and reads the schema location, API layer and
protected routes from it. A project generated before the design file existed gets one with
`npx acaraje design --init`. `acaraje.config.json` is still written for older tooling.

### Updating the panel after a schema change

When your `schema.prisma` or `schema.sql` changes, bring the generated panel up to date with:

```bash
npx acaraje update-schema --dry-run   # review the impact in dry-run.txt
npx acaraje update-schema             # apply it
```

`update-schema` requires `acaraje-design.json` (create one with `npx acaraje design --init`). It
compares your schema with the one the panel was generated from (`lib/parsed-schema.ts`) and plans
every route change:

- **New models** get their routes generated, and **changed models** get theirs regenerated.
- **Removed models** have their routes removed, unless they are protected. Only files Acaraje
  generated are deleted; anything you added to those folders stays.
- **Protected routes** (`PANEL.config.routes.protected`) are never overwritten, modified or
  deleted. A protected route whose model changed or disappeared is reported as a conflict.
- **Renames are never guessed.** A renamed model is handled as a removal plus an addition, so a
  protected old route stays in place while the new one is generated.
- Changes the panel can't represent safely, such as switching database providers or Prisma's
  `Unsupported` type, stop the update before anything is written.

`--dry-run` writes the full impact to `dry-run.txt` (created, updated, removed, preserved and
conflicting routes, affected files, migration requirements, warnings and the next command) and
changes nothing else. The report is only for you to read: `update-schema` never reads it and always
recalculates from the project's current state. Without a `dry-run.txt`, `update-schema` recommends a
dry run and asks whether to proceed (default: no).

Before touching the panel, the database has to match the new schema:

- **Prisma:** `prisma migrate diff` checks the database. If you already migrated, nothing runs.
  Otherwise update-schema offers to run your project's migration: a `db:migrate`, `migrate`,
  `migration:run`, `migrate:dev` or `db:push` script, else `prisma migrate dev` when you keep a
  `migrations` folder, else `prisma db push`. The stock `db:push` script generated panels ship
  (`prisma db push`) runs as `prisma db push --schema <your schema>`. Built-in Prisma commands, including
  `prisma generate`, always get the schema from `acaraje-design.json` (`--schema`). After any
  migration, including one from your own script, the database is checked against that schema again,
  and the update stops unless they match.
- **Pure SQL:** a migration script from `package.json` is offered if there is one. A command is
  never guessed. Otherwise you're asked whether the migration was already applied.

Prisma commands use your project's own Prisma CLI (`node_modules/prisma`, so run `npm install`
first), and the schema path is passed as a single argument, never through a shell. Nothing runs
without your approval (default: no). If the migration is declined while still
outstanding, or fails, the update stops and neither the panel nor `lib/parsed-schema.ts` changes.

When a protected route's model changed and its regenerated code would differ, update-schema
offers an updated copy in `acaraje-update-conflict/<Model>/` (default: no), with each file's
intended path in a comment on its first line. The protected original is never touched. If that
folder already exists from an earlier run, it lists the folders and asks before overwriting them.
The conflict folder is temporary output for you to compare, adopt by hand or delete. Next.js
doesn't route it, and it is excluded in `tsconfig.json` (added to older panels' `exclude` when the
first copy is written).

The new files are generated in `.acaraje-update-staging/` first, verified, and only then applied:
just the files that differ, never a protected one, with a backup so that a failure part-way through
is rolled back. In Prisma mode the backup is kept until the Prisma client has been regenerated; if
that fails, the panel is restored so the next run redoes the update (a migration you approved has
already changed the database, and you're told so). After a successful update, `dry-run.txt` is renamed to `old-dry-run.txt` (replacing
the previous one). Running `update-schema` again changes nothing.

### Run it

```bash
docker compose up -d # If you opted to use docker for development
npm run dev
```

Visit `http://localhost:3000/login` and log in with the username/password you chose.

## Record duplication

A record can be duplicated into a batch of 1 to 100 copies, through `POST /api/crud/<Model>/<id>`
(REST) or the `crud.duplicate` procedure (tRPC). The copies either start from the source's values
or, with Edit before, from one set of values applied to every copy. A batch is created in one
transaction, so it's all or nothing, and the source record is never changed.

What a copy carries over:

- Ordinary values and references to other records are copied. That includes file URLs and storage
  keys, which stay shared: record changes never delete stored files. References are checked
  before anything is written.
- Primary keys, generated values (timestamps, `uuid()`/`cuid()`, sequences), audit fields
  (`createdBy`, `deletedAt`, ...), credentials (passwords, hashes, tokens, secrets) and
  individually unique values are left to the normal create flow, which generates them per copy.
- Collections, many-to-many links and exclusive one-to-one links stay with the source.
- A copy can't repeat the source on every column of a multi-column unique constraint, and more
  than one copy can't share a value entered for a unique column.

If the source record changed since the duplication started, it stops and asks to start again
from the updated row.

In the panel, each row's actions include Duplicate. It turns the row's actions into an inline
confirmation: `Duplicate?`, a Copies input, ✓ to create the copies from the source's values, ×
to cancel, and Edit before. ✓ is disabled while the copies couldn't be created as they are (a
required unique value, a multi-column unique constraint, or more than one copy); hovering it lists
the reasons. Edit before opens the create form, prefilled with what a copy would carry over, and
highlights what has to change; its values apply to every copy. After the batch is created, the
list refreshes with its filters and sorting unchanged. Confirming twice, or retrying after a lost
response, never creates the batch twice. Duplicate is disabled, with an explanation, until the
duplication table below exists.

### The duplication table

Each confirmed batch is recorded under its confirmation id in an `AcarajeDuplications` table, in
the same transaction as the copies. If the response is lost and the confirmation is sent again,
the panel returns the original outcome instead of creating the batch twice. Add the table to
your schema and apply the migration. Then run `npx acaraje update-schema`, or generate the panel
after the table exists. Until then, duplication explains how to set it up and creates nothing.
Its columns must keep these names.

Prisma (on MySQL, write `outcome String @db.Text`):

```prisma
model AcarajeDuplication {
  confirmation String   @id
  model        String
  sourceId     String
  outcome      String
  createdAt    DateTime @default(now())

  @@map("AcarajeDuplications")
}
```

PostgreSQL:

```sql
CREATE TABLE "AcarajeDuplications" (
  "confirmation" TEXT PRIMARY KEY,
  "model" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

MySQL:

```sql
CREATE TABLE `AcarajeDuplications` (
  `confirmation` VARCHAR(100) NOT NULL PRIMARY KEY,
  `model` VARCHAR(255) NOT NULL,
  `sourceId` VARCHAR(255) NOT NULL,
  `outcome` TEXT NOT NULL,
  `createdAt` TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;
```

SQLite:

```sql
CREATE TABLE "AcarajeDuplications" (
  "confirmation" TEXT PRIMARY KEY,
  "model" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "createdAt" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

A row only matters while a retry of that confirmation can still arrive. You own retention, so
rows older than a day can be deleted at any time. The table shows up in the panel like any other,
but it can't be duplicated. A route protected in `acaraje-design.json` keeps its code, so a model
whose `[id]` route (REST) or handlers (tRPC) are protected doesn't get duplication until you
adopt the regenerated code.

## Dashboard Technologies

The generated admin panel is a standalone app — none of this is a dependency of the CLI itself:

| Layer | Technology |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS, Radix UI primitives, `class-variance-authority`, `lucide-react` icons |
| Data fetching | TanStack Query, over REST route handlers or tRPC (your choice at `init`) |
| Tables & forms | TanStack Table, TanStack Form |
| Validation | Zod |
| ORM / DB access | Prisma **or** Kysely (raw SQL), depending on the ORM you chose |
| File storage | MinIO (S3-compatible) or Google Cloud Storage |
| Fake data | `@faker-js/faker` |
| Auth | Signed session cookie, env-configured single admin account |
| Notifications | Sonner |
| Testing | Vitest |

The CLI itself is a small Node/TypeScript tool built on `commander` (argument parsing),
`@clack/prompts` (interactive prompts), `ts-poet` (typed code generation), and `zod`
(prompt-answer validation), bundled with `tsup`.

## Environment Variables

See [`.env.example`](.env.example) at the repo root — most of those variables belong to the
*generated* project (copy them into its own `.env`, which `create-acaraje` also generates for
you pre-filled with the credentials and storage settings you chose).
