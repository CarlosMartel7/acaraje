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
  Select **Stay on this page after creating an entry** to reset the create form after each
  successful save. A failed save keeps your input.
- **Data export** — download a table's current result as CSV, JSON or Excel (see
  [Data Export](#data-export)).
- A **schema metadata viewer**: **Models** (fields, keys, unique and check constraints, indexes),
  **Relations** (foreign keys with their columns and actions) and **Functions & Procedures**
  (PostgreSQL and MySQL routines, with their definitions where the database shows them), each
  compared with the database's own catalog (see [Schema metadata](#schema-metadata)).
- A **trigger manager**: the database's installed triggers, and the audit capture of each table,
  with changes reviewed in the panel and applied by the CLI once you confirm (see
  [Trigger Manager](#trigger-manager)).
- **Database Views** — read-only pages over the views installed in your database, with the same
  search, filters and sorting as model tables (see [Database Views](#database-views)).
- A **seeder** panel to generate fake data per model via `@faker-js/faker`, with per-field rules.
  Set **Records per model** (1–100) to change every card, then adjust individual counts as needed.
  **Seed All Models** follows dependency order and stops before starting if required links form a cycle.
  **Seed in order** checks for existing or newly created parent records before each step. It skips
  blocked models, reports missing parents on their cards and continues with independent models.
- A **drive** page to browse, upload, open, download and delete files in MinIO, Google Cloud
  Storage or Vercel Blob (see [Drive and file storage](#drive-and-file-storage)).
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
  fixed, well-known credentials and ports for Postgres/MySQL/MinIO and the Vercel Blob emulator —
  fine for a local dev loop,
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

Development tools are enabled by default. Set `ACARAJE_DEV_TOOLS=false` in your shell to
disable CLI commands, generated maintenance scripts, Whiteboard, trigger proposals and view
management. Production mode always disables these tools, even with `ACARAJE_DEV_TOOLS=true`.
Deploy the built application without the CLI, local scripts or development credentials. Next's
standalone tracing excludes the CLI, design and maintenance scripts. A shell flag cannot restrict
someone who controls the server or has direct database access.

The package installs the `acaraje` command; `create-acaraje` remains as an alias of the same CLI.

The first question is whether to use your `acaraje-design.json` (see
[the design file](#the-design-file-acaraje-designjson)):

- **No** — a basic installation. You answer the prompts below.
- **Yes** — the installation is driven by `acaraje-design.json` in the current folder. Only the
  admin username and password are asked, since secrets never go in that file (with
  [Better Auth](#better-auth-optional), the first administrator's details instead). If the file is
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
| Storage | `minio`, `gcs` or `vercel-blob` | — |
| Blob access *(vercel-blob only)* | `private` (files only through the signed-in panel) or `public` (files also have direct URLs anyone can open) | `private` |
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

**Note:** `Username` and `Password` are stored in the generated `.env` file rather than in the database, so they don't require fields that may be unnecessary for your database schema. To store accounts in your own database instead, use [Better Auth](#better-auth-optional).

### The design file (`acaraje-design.json`)

`acaraje-design.json` describes an installation: which schema to read, how the panel is
generated, and which features it includes. The CLI reads it; the generated panel never reads it
at runtime. Keep it in your project root, next to `package.json`.

The file is made of UPPERCASE sections, and it is strict: an unknown section or key is an error,
so a typo can't be silently ignored.

- **Core sections** (`PANEL`, `DATABASE`, `AUTH`, `FIELDS`) always apply, so they only have a `config` object.
- **Feature sections** (`STORAGE`, and later ones such as auditing) have `enable` and, when the
  feature owns a database table, `table` at the top level. Every other option goes under `config`.
- **No secrets.** Admin credentials, storage keys and database URLs stay in the generated `.env`.
  A key that looks like a secret (`password`, `token`, `secret`, …) is rejected. The only exception
  is `AUTH.config.models.<model>.fields`, whose keys are Better Auth field names (`password`,
  `token`, …) mapped to the columns that store them.

| Section | Key | Values | Default |
| --- | --- | --- | --- |
| `PANEL` | `config.name` | Names the admin UI route (`app/<name>/...`). Up to 15 characters, with at least one letter or digit (`My Cool Panel!` becomes `my-cool-panel`) | `Acaraje` |
| `PANEL` | `config.api` | `rest` or `trpc` | `rest` |
| `PANEL` | `config.docker` | Also write `docker-compose.yml` | `false` |
| `PANEL` | `config.whiteboard` | Also generate a development-only [Whiteboard](#whiteboard) at `app/<name>/whiteboard/` | `false` |
| `PANEL` | `config.routes.protected` | Generated routes `acaraje update-schema` must never overwrite, modify or delete, by route identifier: a model name for all of its routes (`Product`), or one of its sub-routes (`Product/[id]`, `Product/options`) | `[]` |
| `DATABASE` *(required)* | `config.orm` | `prisma` or `pure-sql` | — |
| `DATABASE` | `config.provider` | `postgresql`, `mysql` or `sqlite`. Required for `pure-sql`, not allowed for `prisma` (Prisma reads it from your schema) | — |
| `DATABASE` | `config.schemaPath` | Folder holding the schema, starting with `/` | `/prisma` or `/database` |
| `STORAGE` | `enable` | Can be left out. If given, it must be `true`: every panel currently includes the file browser | `true` |
| `STORAGE` | `config.provider` | `minio`, `gcs` or `vercel-blob` | `minio` |
| `STORAGE` *(vercel-blob)* | `config.access` | `private` or `public`; must match the access your Blob store was created with. Not allowed for other providers | `private` |
| `AUTH` | `config.mode` | `env` (one admin account configured in `.env`) or `better-auth` (accounts stored in your database through [Better Auth](https://www.better-auth.com), opt-in) | `env` |
| `AUTH` *(better-auth)* | `config.signIn.identifiers` | What people sign in with: `["email"]`, `["username"]` or both | `["email"]` |
| `AUTH` *(better-auth)* | `config.models.<user\|session\|account\|verification>.model` | The model (Prisma) or table (SQL) holding each of Better Auth's records | `User`, `Session`, `Account`, `Verification` |
| `AUTH` *(better-auth)* | `config.models.<model>.fields.<field>` | The field (Prisma) or column (SQL) holding each Better Auth field. `user.fields.displayUsername` may be `null` | Better Auth's own field names |
| `AUTH` *(better-auth)* | `config.hashing.algorithm` | Password hashing. Only `scrypt`, Better Auth's default, is supported | `scrypt` |
| `AUTH` *(better-auth, required)* | `config.access` | `{ "field": "<user field>", "allowedValues": ["…"] }`: only users whose field holds exactly one of these values can use the panel | — |
| `FIELDS` | `config.mappings` | Fields that get a file picker or a color picker in the record forms, each named by `model` and `field`. See [Mapped form fields](#mapped-form-fields) | `[]` |
| `GRAPH` | `config.graphs` | Interactive graphs built from model relationships. See [Graph / Tree Editor](#graph--tree-editor) | `[]` |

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

#### Mapped form fields

By default every field gets the standard control for its type. `FIELDS.config.mappings` opts
individual fields into a dedicated control. Nothing is inferred from a field's name or type: only
the fields you list change.

```json
{
  "FIELDS": {
    "config": {
      "mappings": [
        { "model": "Product", "field": "coverPath", "kind": "file", "media": "image", "allowExternalUrls": true },
        { "model": "Product", "field": "galleryPaths", "kind": "file", "media": "image", "multiple": true, "maxItems": 6 },
        { "model": "Product", "field": "specSheetPath", "kind": "file", "media": "document", "acceptedMimeTypes": ["application/pdf"] },
        { "model": "Product", "field": "accentColor", "kind": "color", "format": "hex" }
      ]
    }
  }
}
```

| Key | Applies to | Values | Default |
| --- | --- | --- | --- |
| `model`, `field` *(required)* | every mapping | The model and field (Prisma) or table and column (SQL), spelled as in your schema | — |
| `kind` *(required)* | every mapping | `file` (a Drive file picker) or `color` (a color picker) | — |
| `media` *(required)* | `file` | `image` (selected files are previewed) or `document` (shown by filename, with a download link) | — |
| `multiple` | `file` | `true` keeps an ordered list of files | `false` |
| `acceptedMimeTypes` | `file` | MIME types or families (`application/pdf`, `image/*`). An `image` field accepts only `image/*` types | any type |
| `maxSizeBytes` | `file` | Largest file accepted, in bytes | the panel's upload limit |
| `maxItems` | `file`, `multiple: true` | Most files the field holds | no limit |
| `allowExternalUrls` | `file` | Also accept an `http(s)` URL, stored as entered | `false` |
| `format` | `color` | `hex` (`#RRGGBB`) | `hex` |

A single file is stored as its storage path in a text field (`String` in Prisma, `TEXT`/`VARCHAR`
in SQL), read exactly as written, so a name such as `[draft]cover.png` is fine. A `multiple` field stores an ordered JSON array of paths, so it needs a `Json` field in
Prisma, or a `JSON`/`JSONB` column in SQL (a SQLite table may also use `TEXT`). A color is stored
as text. A field can be mapped only once, and the record's id, foreign keys, enums, list fields and
`createdAt`/`updatedAt` can't be mapped. Better Auth's models stay out of the panel, so they can't
be mapped either.

In the create and edit forms, a `file` field shows its selected files and a **Choose file** button.
It opens a Drive picker: browse the folders and pick files. A `multiple` field can mix files
from several folders, reorder them and remove some. The selection reaches the form only when you
click **Apply**. **Cancel**, Escape or closing the picker keeps the field as it was. With
`allowExternalUrls`, you can also paste an `http(s)` URL. Inside a folder, **Upload** stores new files there,
checked against the field's accepted types and size limit. Each file shows its progress, and one
notification sums up the batch. Uploaded files join the selection. They stay in Drive even if the
record is never saved. A name that's already taken is never overwritten: use the existing file,
or upload under another name. Retry re-sends only the failed files. Each selected file shows a preview. A stored image appears as a
thumbnail, and a document shows its name, type, size and a download link. Both are served
through the signed-in panel (`/api/drive/file`), whatever the provider or access mode. A stored
file that's gone, or storage that can't be reached, is flagged at the file, and its reference is
kept until you remove or replace it. An external URL's image is loaded by your browser only: the
panel's server never fetches it. Removing, replacing or clearing a reference never deletes a
stored file. In the record list, mapped fields show the file name (and how many more) or a color
swatch. If storage can't be read, the picker
says so and the rest of the form keeps working. A `color` field shows an inline color panel
(saturation area, hue slider, hex input and preset swatches), which needs no storage. A problem
the server reports on save is shown at its field, or at the item in a list. Copies made with
**Duplicate** keep the standard controls for these fields.

When a record is created or saved, REST and tRPC alike, the server checks each mapped value it
receives before writing anything. A file path that is new or changed must exist in storage, have
an accepted type (the content type it was stored with) and fit `maxSizeBytes`. A `multiple` field
also respects `maxItems` and can't list a file twice. An external URL is stored as entered and
never fetched. A URL with a user name or password, or a temporary signed link (S3/MinIO or GCS
signatures), is refused. A path the record already holds is kept as it is, even if its file was
deleted or storage is down, so editing other fields never fails because of it. Clearing a field
stores `null` (an empty list for `multiple`) when the schema allows it. A required field can't be
cleared. A color is stored as lowercase `#rrggbb`. A refused save answers `422` (`503` when
storage couldn't be reached to check a file), with one entry per problem in `fieldIssues` (REST)
or the error's `data.fieldIssues` (tRPC). Saving a record never writes, replaces or deletes a
stored file.

Data Import runs the same checks on every imported row, in the preview and again when the import is
confirmed. A row with an invalid color, or a file that is missing or outside the field's limits, is
rejected with the reason, and accepted rows are stored with normalized values (colors as lowercase
`#rrggbb`). A `multiple` field takes a JSON list of paths, such as `["a.png","b.png"]` in a CSV
cell, also when a SQLite table keeps it in `TEXT`. A file named on many rows is looked up once.

If you customize record creation, review the same rules in Data Import preview and confirmation.
Generated panels include the `acaraje-import-compatibility` skill linked in `AGENTS.md`. It traces
both paths, reports differences with file references, and proposes changes for you to review.

`acaraje init` and `acaraje update-schema` check every mapping against the schema before they change
anything. A mapping that doesn't fit (a field that was removed, renamed or given another type) stops
the command with the model, the field and the reason, for example:

```text
FIELDS.config.mappings: Product.galleryPaths: an ordered list of files needs a Json field, but "galleryPaths" is String
```

#### Creating the file for an existing project

```bash
npx acaraje design --init
```

Inspects the current project (its schema folder, ORM, database provider, API layer, Docker and
storage setup) and writes an `acaraje-design.json` with those settings. The only question is
whether to use Better Auth for panel sign-in (default: No). Answering Yes writes a complete,
editable `AUTH` section with Better Auth's standard model and field names, email sign-in, scrypt
password hashing, and panel access for users whose `role` is `admin`; adjust it to your schema.
No routes are protected at first, and the command warns about it. It never replaces an existing
`acaraje-design.json`.

When the same setting comes from several places, the CLI uses the first one it finds: a
command-line flag (for example `--api`), then `acaraje-design.json`, then the default above.

`acaraje update-schema` requires `acaraje-design.json` and reads the schema location, API layer and
protected routes from it. A project generated before the design file existed gets one with
`npx acaraje design --init`. `acaraje.config.json` is still written for older tooling.

### Better Auth (optional)

By default the panel has one admin account, configured in `.env`. With
[Better Auth](https://www.better-auth.com) (1.7), accounts live in your own database tables and
only users you allow can enter the panel. It's opt-in, set up through `acaraje-design.json`, and
meant for new projects.

#### Setting it up

1. Add Better Auth's tables to your schema: a user, session, account and verification model (Prisma)
   or table (SQL), plus a field that decides who may use the panel, such as `role`. The names can
   be your own: you map them in the design file. A user model needs an `email` column even when
   people sign in with a username, because Better Auth requires one on every account.
2. Run `npx acaraje design --init` and answer **Yes** to Better Auth (or add an `AUTH` section by
   hand, see [the design file](#the-design-file-acaraje-designjson)). Edit `AUTH.config` to match
   your schema:

   ```json
   "AUTH": {
     "config": {
       "mode": "better-auth",
       "signIn": { "identifiers": ["email", "username"] },
       "models": {
         "user": { "model": "Member", "fields": { "email": "mail" } },
         "account": { "model": "Credential", "fields": { "password": "passwordHash" } }
       },
       "access": { "field": "role", "allowedValues": ["ADMIN"] }
     }
   }
   ```

   Every model and field left out uses Better Auth's standard name (`User`, `email`,
   `emailVerified`, `createdAt`, ...). `access` has no default. Only users whose access field holds
   exactly one of `allowedValues` can use the panel, so a missing value, any other value, or the same
   value in another case is denied.
3. Run `npx acaraje init` and answer **Yes** to using the design file.

#### What `acaraje init` does

1. **Checks the design against your schema** before asking anything else, and lists every problem
   at once. It checks that every model and field exists with a suitable type, and that email,
   username and the session token are unique. Fields Better Auth may leave empty must be optional,
   and other required columns need a default. The ids must all be the same kind (text, UUID or
   auto-increment). The access field must be a text or enum field outside Better Auth's own fields;
   for an enum, the allowed values must be among its values.
2. **Installs the project's dependencies** and **checks the live database** through Better Auth
   itself (and, with Prisma, by reading every mapped column). The database comes from `DATABASE_URL`
   in `.env`, which re-runs keep. Nothing is ever created or migrated: if a table or column is
   missing, init lists them and stops. Create them yourself (for example with `npx prisma db push`,
   or by running your SQL), then run `npx acaraje init` again. Better Auth panels never run
   `prisma db push` for you.
3. **Offers to create an administrator** through Better Auth. Skip to reuse existing accounts or
   run `npx acaraje auth create-admin` later. Enter an unused email, username if configured,
   password twice and one allowed access value. This never promotes an existing user.
4. **Generates the panel**. If generation fails after account creation, skip provisioning on retry.

With local Docker, init writes Compose before checking Better Auth. For a new Compose file it
offers to start PostgreSQL or MySQL and wait for readiness. Apply your migrations in another
terminal before continuing. Existing Compose files are preserved. Start those yourself with
`docker compose up -d --wait`. Check that DATABASE_URL targets the intended database.

#### Accounts and registration

**Data → Accounts** manages users and active sessions. All users with panel access can create,
edit, invite and remove users and revoke sessions. You cannot delete yourself or revoke your own
panel access by editing your role. Invitation links are single use and expire after 24 hours.
Copy the link and send it privately. The recipient sets their own password. The inviter must
still have panel access. A failed acceptance may require a fresh link.

Optional settings inside `AUTH.config` for an application with ADMIN and LEARNER roles:

```json
{
  "mode": "better-auth",
  "access": { "field": "role", "allowedValues": ["ADMIN"] },
  "registration": { "accessValue": "LEARNER" },
  "sharedSessions": true
}
```

Omit registration to disable public sign-up. When enabled, `/register` assigns the specified
non-panel value server-side. Session sharing allows application users to sign in through
Better Auth while the panel still enforces its access rule. Both features default to off.

After editing Better Auth settings, run `npx acaraje auth sync` in a stopped panel. Review
the settings and files before confirming replacement. It backs up existing files locally,
checks the database and restores files on check failure. Apply migrations and regenerate
Prisma Client first if needed. Run `npx acaraje update-schema` afterwards. This command
requires an existing Better Auth installation and does not convert an environment login.

#### What the panel gets

- `lib/auth/better-auth.ts`, the Better Auth instance built from your design. Public sign-up is
  disabled by default, and the access field is read-only to Better Auth's endpoints.
- `lib/auth/access.ts`, the access rule. By default Better Auth refuses a session to any account without
  access, even through its own `/api/auth/sign-in/*` endpoints.
- A login page that asks for the email, the username, or either. With both, an identifier containing
  `@` is treated as an email.
- On every request, `proxy.ts` checks the session and the access rule against the database for each
  panel page and each API call, REST and tRPC alike. tRPC procedures check again. With no session
  (or an expired one) the answer is 401, without access it's 403, and pages redirect to `/login`. A
  changed access value applies on the next request.
- `scripts/acaraje-auth.ts`, which init runs with the project's own `tsx`:
  `npx tsx scripts/acaraje-auth.ts check` re-checks the database at any time.
- A `.env` with `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`. Set `BETTER_AUTH_URL` to the panel's
  public URL in production.

#### Supported setups and limits

- Prisma or raw SQL, on PostgreSQL, MySQL or SQLite, with REST or tRPC. `npm run test:better-auth`
  checks all four combinations end to end on SQLite: init, the database check and the first
  administrator, then a built, running panel's sign-in and access rules.
- Ids are text (Better Auth's own random ids), UUID columns, or auto-incrementing integers, the same
  kind in every Better Auth model.
- Password hashing: `scrypt` only, Better Auth's default.
- Node.js 20.12 or later, since `scripts/acaraje-auth.ts` loads `.env` with `process.loadEnvFile`.
- New projects only: there's no migration from the `.env` account or from an existing identity system.
- The access rule is one field and a list of exact values. Roles and permissions beyond that aren't
  managed.
- Run `npx acaraje auth sync` before updating a changed Better Auth mapping or access rule.
- The generic panel leaves out the four mapped Better Auth models (user, session, account and
  verification, whatever their names): no record pages, CRUD API (REST or tRPC), relation lookup,
  stats or seeding for them, at init and through `update-schema`. Session tokens, password hashes
  and verification values stay with Better Auth. Single-column references to the user ID have an account picker
  in CRUD forms. Set `ACARAJE_SEED_USER_ID` to an existing test account for required links.
  If a mapped model no
  longer exists in the schema, `update-schema` stops before changing anything.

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

Every update also refreshes the [schema metadata](#schema-metadata) from the database catalog. If the
catalog can't be read once the panel holds verified metadata, the update stops before anything is
applied (a migration you approved has already run) and the previous metadata is kept.

### Schema metadata

The **Models**, **Relations** and **Functions & Procedures** pages show what your schema declares
next to what the database itself reports. Each item is marked:

| Mark | Meaning |
|---|---|
| verified | Declared in the schema and confirmed in the database. |
| differs | Declared in the schema, but the database has it differently. |
| schema only | Declared in the schema, but the database doesn't have it. |
| database only | In the database, but not declared in the schema. |
| unverified | Declared in the schema; the database catalog hasn't confirmed it. |

**Models** also has a **List** / **Diagram** switch (the diagram's address ends in `?view=diagram`).
The diagram shows every model, and every table only the database has, as a card listing all its
columns with their types, nullability (`?`) and `PK` / `FK` tags. Each foreign key is a line between
the exact columns it links; a composite key draws one line per column pair.

- A **solid line** is a key the database catalog confirmed, drawn as the database has it.
- A **dashed line** is a key only the schema declares, or one the catalog hasn't confirmed.
- A line between two card headers, labelled **column mapping unavailable**, links tables whose
  columns can't be paired from the metadata.

Selecting a card or a line highlights its columns and the cards it links and dims the rest; no card
is ever hidden. The selection says in words whether the key is verified, lists its column pairs,
and links to **Open in List** and **View in Relations** for the full details. You can pan, zoom and
drag cards, and **Fit all** brings the whole schema back into view. Dragged positions aren't saved:
opening the diagram again lays it out afresh.

The pages read saved snapshots (`lib/parsed-schema.ts`, `lib/parsed-routines.ts`), never the live
database, so they're read-only and cost no queries. The snapshots are refreshed together, by the
CLI only:

- **`acaraje init`** reads the catalog once the project can reach its database. Without access (no
  database yet, wrong credentials), the panel shows the schema's declarations as unverified and
  Functions & Procedures as unavailable until a later `update-schema` reads it.
- **`acaraje update-schema`** reads the catalog after the migration step, through the panel's own
  database client and `DATABASE_URL`. If the read fails on a panel that already holds verified
  metadata, the update stops and the previous metadata is kept as it was: newer declarations are
  never shown next to an older catalog read, and a failed read never looks like a removal.

The catalog is read with fixed `SELECT`s on the database's catalog views, run by
`scripts/acaraje-catalog.ts`. It sees what the panel's database role may see:

- **PostgreSQL:** tables and routines in the schemas of the connection's search path (Prisma's
  `?schema=`, or the role's and database's `search_path`). An unqualified table is matched with the
  first schema in that path that has it, as PostgreSQL resolves it; a same-named table elsewhere is
  shown as database only. A routine is listed when the role owns it (or belongs to the owning role)
  or may execute it, and its definition is shown only when the role owns it; otherwise the page
  says the definition is withheld.
- **MySQL:** the connection's database. A routine's definition is shown only to its definer or a
  user with the `SHOW_ROUTINE` privilege (or `SELECT` on `mysql.proc`). Check constraints need MySQL
  8.0.16 or later, expression indexes 8.0.13.
- **SQLite:** the database file, which has no stored functions or procedures.

Routine definitions are saved in the panel's source and shown to every signed-in user, so give the
panel's role access only to routines whose bodies they may read. Other databases are not
inspected: their declarations stay unverified.

### Database Views

**Database Views** (in the sidebar, under the models) lists every view the last catalog read found,
and opens each one as a read-only table: search, filters, sorting and pagination work as on a model's
table, on the server, and only on the columns the catalog verified. There is no create, edit,
duplicate, delete, seed or import for a view, and nothing on the page writes to the database.

- **Which views:** the same rules as the [schema metadata](#schema-metadata) catalog read. On
  PostgreSQL, ordinary views in the connection's search path that the panel's role owns or may
  `SELECT` from (materialized views and views installed by extensions aren't listed); on MySQL, the
  connection's database; on SQLite, the database file. A view declared in `schema.sql` never becomes
  a model.
- **Columns:** a column can be filtered and sorted when its type is text, a number, a boolean or a
  date and time. Other types (arrays, `uuid` on PostgreSQL, times of day, and columns the database
  gives no type, such as SQLite's `COUNT(*)`) are shown but can't be filtered or sorted. SQLite
  dates can't be filtered in Prisma panels, which store them in a different format.
- **Row order:** a view has no key, so rows are ordered by the column you sort by, then by every
  other sortable column in the view's order, and the page says so. Pages are read with an offset:
  rows that change while you page through may repeat or be skipped, and rows equal in every sortable
  column may swap places.
- **When the database changes:** the pages read `lib/parsed-views.ts`, which `acaraje init`,
  `acaraje update-schema`, `acaraje views sync` and `acaraje views apply` refresh. If reading a view
  fails while the panel runs with `next dev`, the page checks the database catalog to say why: the
  view was dropped or its columns changed (run `npx acaraje views sync`), or the database can't be
  reached. A deployed panel doesn't run those
  checks: it says the view couldn't be read and logs the error on the server. Every read, deployed or
  not, also confirms that the name still belongs to a view: if a table (or anything else) was created
  under it, the page refuses to read it and asks you to synchronize (`npx acaraje views sync`),
  because a table may hold rows the view never showed.

**Removing a page:** in a panel started with `next dev`, **Remove page** on a view's page takes it
out of the panel: the sidebar, Database Views, its address and its API reads (and exports) no longer
reach it, while the view stays in the database. Removed pages are listed under **Removed pages** on
Database Views, with **Restore page**. The choices are saved in `acaraje.views.json` in your project
root (`{ "removed": [view ids] }`). Commit it: a deployed panel uses the file it was built with and
can't change it. `acaraje update-schema` never rewrites the file, so a removed page stays removed
after synchronizing, also when its view is dropped and created again. If the file doesn't hold a
list of ids, every view's page is hidden until it is fixed.

A view's definition and the tables it reads are collected with the catalog, but the pages don't
show them, and only the definitions the panel's role may see (on PostgreSQL, views it owns) are
saved in the panel's source. Only the SQL manager below sends a definition to the browser, and only
from a panel started with `next dev`.

**Changing a view:** a panel started with `next dev` prepares changes to the views themselves:
**New view** on Database Views, and **Edit definition** and **Drop view** on a view's page. The
panel never runs your SQL. Write one `CREATE VIEW name [(columns)] AS SELECT ...` statement (an edit
starts from the installed definition and keeps the view's name), then **Review** checks it against
the last catalog read and shows the installed and proposed SQL, the output columns added and
removed, the views that read it, the target database and every statement that will run. Ordinary
views only: materialized and temporary views, `IF NOT EXISTS` and MySQL's view options are refused.

- **Nothing cascades.** A drop is refused while another view reads the view, and an edit is refused
  when it removes or renames a column such a view may read, or when its columns can't be read from
  the SQL (`SELECT *`, an expression without an alias). Readers come from the catalog's
  dependencies, or (on SQLite, or when the catalog can't say) from the names in their definitions;
  on MySQL and SQLite a view whose definition can't be read blocks the change, since no one can tell.
- **How an edit runs:** an edit keeps what the view carries besides its definition, or is refused.
  - **PostgreSQL** replaces the view in place (`CREATE OR REPLACE VIEW`) whenever its existing
    columns stay first, in order, which keeps its privileges, triggers, rules, comments and owner;
    its options (such as `security_barrier`) are stated again. Any other change drops and creates
    the view again, which is refused when other views read it or when it would lose any of those.
  - **MySQL** always replaces in place and states the view's `ALGORITHM`, `DEFINER`,
    `SQL SECURITY` and `CHECK OPTION` again, since `CREATE OR REPLACE VIEW` resets them otherwise
    (a check option your SQL writes wins).
  - **SQLite** drops and creates the view in one transaction, then creates its triggers again from
    their own statements; an edit that removes columns those triggers may read is refused.
  - An edit is refused while these details couldn't be read (run `npx acaraje views sync`). A drop
    says what goes with the view.
- **Save for the CLI** writes the reviewed change to `.acaraje/view-proposals/<id>.json`, a folder
  that keeps itself out of version control, and shows the command that prepares its migration
  (`npx acaraje views prepare <id>`). The proposal names the database without credentials.

Then, in the project:

1. `npx acaraje views prepare <id>` reads the catalog again and refuses a change that no longer
   applies: a proposal edited after it was saved, one for another panel or for a database other than
   the one `DATABASE_URL` points to, a view that changed or disappeared since the review, a view or
   table now holding a name it creates, views that read it now that didn't then (a drop is
   refused outright while any view reads it), or privileges, options or triggers that changed since. It writes the reviewed statements as a migration: a
   Prisma migration when `prisma/migrations` exists (so every database that runs your migrations
   gets it), otherwise a SQL file in a `view-migrations` folder next to your schema. Add
   `--prepare-only` to stop there.
2. It then asks, separately and defaulting to no, whether to apply the change to the database it
   names. `npx acaraje views apply <id>` asks the same for a prepared change later. The check runs
   again right before the statements do, and the statements are exactly the prepared migration's: a
   changed migration file is refused. Prisma projects run it with `prisma db execute` and record the
   migration as applied with `prisma migrate resolve`.
3. Afterwards the CLI reads the catalog again, updates the views the panel shows
   (`lib/parsed-views.ts`) and reports whether the change is installed, including whether an edit
   kept the view's privileges, options and triggers. Removed pages stay removed. If that read fails
   or can't list the views, the panel keeps the last verified views and the CLI reports that the
   change ran but still needs verifying: run `npx acaraje views sync` once the database can be read.

**Synchronizing views changed elsewhere:** after a view changes outside the panel (your own
migration, SQL run by hand), run `npx acaraje views sync`. It reads the catalog again, records the
installed views in `lib/parsed-views.ts` and lists the views added, changed and removed (a renamed
view is both removed and added). The pages, the sidebar and the API read that file, so nothing is
regenerated, and `acaraje.views.json` is never touched. It writes nothing to the database, and if the
views can't be read the panel keeps the last verified ones. `npx acaraje update-schema` refreshes the
views too, together with the rest of the schema metadata.

**Deploying:** a deployed panel only reads views. Its Database Views pages, API reads and exports
use the `lib/parsed-views.ts` and `acaraje.views.json` it was built with, so commit both, together
with the migrations `views prepare` wrote, and deploy them where those migrations run (Prisma
migrations reach every database that runs `prisma migrate deploy`; for `view-migrations`, add them
to how you migrate your other databases). Changing a view, removing a page and the catalog checks
after a failed read happen only in a panel started with `next dev`: when a deployed view changes,
run `npx acaraje views sync` locally against that database's schema, commit and redeploy.

### Graph / Tree Editor

Open **Graph** in the sidebar to explore records and their relationships. Select a graph and,
if configured, a group. **All** shows records across groups. Search by record ID or by title
when the title field is text. Select a node to open **Edit** and use the CRUD form. Switch to
**Links** to inspect incoming paths (solid) and outgoing paths (dashed orange).
Use **Delete record** in the Edit tab to delete the underlying database record after confirmation.
Expand the filter tags with the arrow on the right. In **Tree**, drag a node to move it.
**Reset positions** restores the layout. Dial keeps its nodes fixed and supports pan and zoom.
Positions reset when switching views or groups and never change the records.

To link records in **Tree**, drag the source node’s right dot onto the target, or choose **Link** and
select both nodes in order. Review the direction and relationship, then choose **Save link**.
The server checks the configured relation and group and rejects duplicate links and occupied
single references. A SQL join table needs defaults for any additional required columns.

Use **Expand node** to load its immediate neighbors and **Open record** to go to
the CRUD page. Following a link outside your current group switches to **All** and selects that
record. Use Tab to move between controls and nodes, and Enter to select a focused node.

Add a `GRAPH` section to `acaraje-design.json` before generating the panel, or run
`npx acaraje update-schema` after editing it in an existing panel generated with graph support.
For a Prisma model `Subject` with `needs Subject[] @relation("Prerequisites")` and its inverse
`neededBy Subject[] @relation("Prerequisites")`, and a `formations` relation to a model with a
`name` field, use this configuration.

```json
{
  "GRAPH": {
    "config": {
      "graphs": [
        {
          "id": "prerequisites",
          "label": "Subject prerequisites",
          "model": "Subject",
          "node": { "titleField": "title", "detailFields": ["semester"] },
          "group": { "relation": "formations", "labelField": "name" },
          "layout": { "columnField": "semester" },
          "edges": [
            { "relation": "needs", "outgoingLabel": "Needs", "incomingLabel": "Required by" }
          ]
        }
      ]
    }
  }
}
```

- Graph edges connect records of the configured model. The model and the optional group model
  each need a single supported primary key named `id`. Prisma graphs use relation field names.
  An edge points from the source record to the related record by default. Set its `direction`
  to `"incoming"` to reverse it.
- In a SQL schema, use the name of a foreign-key column, such as `parentId`, or its reverse path,
  such as `incoming:Subject.parentId`. For a join table, use
  `via:Prerequisite.subjectId.neededId` as the edge relation and
  `via:Membership.subjectId.formationId` as the group relation. Both columns in each path must
  be declared foreign keys pointing to the corresponding tables.
- To enable Dial, add `"dial": { "enabled": true, "categoryField": "category", "levelField": "semester", "sectors": [{ "value": "Math", "color": "#93B5FF" }] }`
  to a graph. Both fields must be available display fields. Optional sectors are ordered
  as listed and accept unique values and optional six-digit hex colors. Omit `dial` or
  set it to `{ "enabled": false }` for Tree only.
  Dial groups records by the full category text, ignoring spaces at the ends and preserving case.
  Long category labels are shortened on screen.
- Omit `layout` for an automatic left-to-right layout. Set `layout.columnField` to arrange
  nodes by a field such as semester. Omit `group` to use a single scope.
- The signed-in panel's graph API projects only the configured display fields and record IDs.
  Set lower per-graph limits under `limits` as needed. The defaults and maximums are 50 initial
  records (`initialNodes`), 200 loaded records (`nodes`), 500 links (`edges`), five steps for
  path highlighting (`depth`), 20 search matches (`search`), and 50 groups (`groups`).
  The graph shows when results are partial.

**Upgrading an existing Tree panel to Dial.** `update-schema` applies Graph settings once the
panel has the Dial code and dependencies. Generate a fresh panel in a separate folder with
the same ORM, database provider and API layer. To keep your existing panel:

1. Bring over the files under `components/routes/graph/` and `lib/graph/` from the fresh panel,
   except `lib/graph/config.json`. Merge any local changes to those files and keep the existing configuration.
2. Merge `query/hooks/use-graph.ts` and the matching endpoint, either `app/api/graph/route.ts`
   or `server/trpc/routers/graph.ts`. Check the versions of `@xyflow/react` and `@dagrejs/dagre`
   against the fresh panel's `package.json` and install any missing dependencies.
3. Enable Dial in `acaraje-design.json`, run `npx acaraje update-schema`, and restart the panel.

### Whiteboard

The Whiteboard is a development tool for composing a dashboard from the
[Component Registry](#component-registry) with sample data, before any query exists. Set
`PANEL.config.whiteboard` to `true` before `npx acaraje init` and open `/<panel>/whiteboard` while
`npm run dev` runs.

In an existing panel, `npx acaraje whiteboard add` adds an instance whatever the setting says. It
finds the panel through `acaraje-design.json`, creates the first free folder among `whiteboard`,
`whiteboard-1`, `whiteboard-2`, … and prints the instance's URL. Existing instances and the pages
exported into them are never touched.

Everything an instance uses lives in its own folder, `app/<panel>/whiteboard/`: the editor,
preview copies of the catalog components under `_components/`, and the pages you export into it.
It never appears in the sidebar, it requires the panel's normal sign-in, and a production build
answers 404 for the editor and every page under it. Delete the folder when you no longer need it:
nothing outside it depends on it.

Click an empty cell to add a piece, drag it by its grip or resize it from its corner (or use the
arrow keys, with Shift to resize), and switch to **Mobile** to see the same layout stacked. To keep
a layout, name the page (`page-1` is suggested) and use **Export to Project**: in Chromium-based
browsers you pick the instance's folder once, and the page is written to
`app/<panel>/whiteboard/<name>/page.tsx` and opens at `/<panel>/whiteboard/<name>`. In other
browsers, **Download TSX** saves the same `page.tsx` for you to place there. An existing page
folder is never replaced. The exported page imports the preview copies with its sample data; it
names the `component add` command to install the components it uses, and each agent note is a
comment beside its piece.

Two agent skills work with the Whiteboard. [`skills/generate-whiteboard.md`](skills/generate-whiteboard.md)
reads the schema and proposes dashboards. Once you approve them, it drafts them as preview pages in
an instance. [`skills/whiteboard-to-dashboard.md`](skills/whiteboard-to-dashboard.md) turns
exported pages into real dashboards: it installs the components, writes the queries, pages,
loading states and (if you ask) sidebar entries, and leaves the Whiteboard folder for you to
delete.

### Component Registry

Use the [Whiteboard chart guide](docs/whiteboard-chart-guide.md) to match a visual reference
to its component ID and variant.

The CLI bundles a catalog of dashboard components (charts, cards and blocks) as editable React
source. `npx acaraje component list` shows the components this CLI version ships, and
`npx acaraje component add <id...>` copies the ones you name, with the shared files they need,
into `components/acaraje/`. Missing npm dependencies (such as `recharts`) are added to
`package.json`; run `npm install` afterwards.

The installed files are yours. Running `component add` again reuses identical files and never
replaces one you edited: it reports the file as a conflict and leaves it as it is. A dependency your
project already declares is never changed; if the range you declare allows versions the component
doesn't support, the command reports it. The command exits with an error when anything was not installed as asked.

### Data Export

Each model's CRUD table has an **Export** button. It downloads every record matching the table's
current filters, search and sort, across all pages, not just the one on screen, whatever the page
size. After a preset is applied, the export follows the table as it is now, including changes made
since. The download starts only once the whole file is ready.

Database View pages have an **Export** button too, with the same formats, options and limits. It
exports the view's verified columns (**Visible** follows the page's **Columns** control, **All
fields** is every column in the view's order) and every row matching the page's search, filters and
sort, ordered as the page orders them. The rows are read in one statement, so the file is one
consistent result even though a view has no key. A column the catalog gave no type (such as
SQLite's `COUNT(*)`) is exported as text. A view whose page was removed can't be exported, and an
export is refused if the name is no longer a view in the database.

| Format | What you get |
| --- | --- |
| CSV | UTF-8 with a byte-order mark, a header row of column labels, one row per record. Nulls are empty cells; arrays and objects are compact JSON in one cell. Text starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` so spreadsheet apps don't run it as a formula; numbers are left as they are. |
| JSON | An array of objects keyed by field name. Nulls, arrays and objects stay native; big integers and decimals are strings, so no digit is lost. |
| XLSX | One sheet with a bold, frozen header row. Numbers up to Excel's 15 significant digits, booleans, and dates (UTC or without a time zone, from March 1900 on) are native cells; everything else is text. A value longer than the 32,767 characters an Excel cell holds is refused, naming its column, with an offer to export as CSV or JSON instead. |

Dates are ISO 8601 in CSV and JSON.

The export dialog offers:

- **Columns:** **Visible** exports the columns the table shows, in the table's order (by default
  the model's first 8 fields; change them with the table's **Columns** control or a preset).
  **All fields** exports every field of the model itself, in schema order. Relation fields aren't
  included.
  `passwordHash` is never exported, and an export can't filter, sort or search on it.
- **Only the last characters of UUIDs?** (on by default): UUID columns keep only their last 8
  characters. UUID columns are those the schema types as UUIDs (Prisma `@db.Uuid` or
  `@default(uuid())`, SQL `UUID`) and the foreign keys that reference them. Different IDs can
  end the same way, so uncheck it to export full UUIDs.

An empty result asks for confirmation before downloading a file with only the header (or `[]`).

Two server settings bound each export. Set them in the panel's `.env`:

| Variable | Default | Limit |
| --- | --- | --- |
| `ACARAJE_EXPORT_MAX_ROWS` | `10000` | Most records one export may contain. |
| `ACARAJE_EXPORT_MAX_BYTES` | `67108864` (64 MiB) | Most bytes one export may read and generate. Records are read in batches sized from the budget left, and each value is counted as it arrives, so reading stops at the batch that passes the budget. The file is counted as it is written too (the CSV or JSON text, or the XLSX sheet before compression). |

An export over either limit is refused with a message to refine the filters or export fewer
columns. It's never cut short. A value that isn't a positive whole number makes exports fail with
an error naming the variable.

The count and every batch run in one read-only snapshot transaction (repeatable read on
PostgreSQL and MySQL; SQLite transactions are serializable), so records written during an export
can't shift between batches. Batches follow the table's order completed by the model's primary key
(or a unique field, or, for a table with neither, every sortable column).

Any signed-in session can export, as it can read the tables. The dialog calls
`POST /api/export/<Model>` (a plain route in REST and tRPC panels alike).

**Panels generated before Data Export:** `update-schema` writes the export route
(`app/api/export/[model]/route.ts`) and `lib/export/`, but it doesn't change `package.json` or
regenerate components. So in an older panel:

- install the Excel writer's dependency, or the build fails: `npm install fflate@^0.8.3`;
- the **Export** button and dialog aren't added. Only panels created with `acaraje init` have them,
  though the route works for any panel.

### Saved Table Presets

Presets are named table settings shared by everyone who can sign in to the panel. Each one belongs
to one model's table or one Database View.

Each table also gets **Columns** (show, hide and reorder columns; one always stays shown) and
**Rows per page** (20, the default, 50 or 100). Both come from the schema, not from the rows, so an
empty table can be configured too. The table's settings live in its address, so a configured table
can be reloaded, bookmarked or shared.

A preset saves the search, filters, sorting, columns and page size. Using them:

- **Applying** a preset happens only when you choose it. It goes back to page 1 and clears the
  selected rows. Changing the page size also goes back to page 1.
- **Modified** shows when the table no longer matches the applied preset. Changing the table never
  saves the preset: use **Update preset**, **Save as new**, or **Reapply** to go back to what it
  saved. **Clear** returns to the table's usual settings, with no preset.
- **Names** are unique per table (case and surrounding spaces ignored). Saving under a taken name
  is refused, and the existing preset is kept; you can update that preset instead or pick another
  name.
- **Deleting** the applied preset keeps the settings on screen and only removes the link to it.
- **A preset that no longer fits** (a column removed, a filter or sort its field no longer
  supports) is applied only after you review what changes. Applying the corrected settings doesn't
  change the saved preset until you update it. A filter is never dropped silently, because that
  would show and export more rows than the preset meant.
- **A renamed model or view** doesn't take its presets along: they stay saved under the old name.

**Where presets are kept:** in one JSON file per panel installation, in the panel's own storage, at
`acaraje/presets/<installation id>.json`. The installation id is in `acaraje.installation.json` in
your project root, which `acaraje init` creates once and never rewrites. Commit it: a deployed panel
uses the id it was built with, so it shares presets with your local panel when both use the same
store, while another project using the same bucket keeps its own file. A fresh installation has no
file until the first preset is saved.

- **Private storage only.** On a public Vercel Blob store anyone with a file's URL could read
  presets, so presets are unavailable there. MinIO and GCS stores are always private.
- **Drive can't access presets.** The entire `acaraje/presets/` namespace is hidden from Drive and
  cannot be read, uploaded to, created in, or deleted. This applies to every installation sharing
  the store, so one panel cannot reach another panel's preset file. The containing `acaraje/`
  folder is hidden and cannot be deleted because it holds the reserved namespace.
- **Shared storage needs current panels.** A panel generated before Saved Table Presets does not
  know about the reserved namespace. Do not share a store with an older panel if that panel has
  Drive access to the same private bucket.
- **A file the panel can't read is kept.** If the file isn't valid JSON, breaks the format, or has
  another format version, the panel leaves it as it is and says why, and no preset can be saved,
  renamed or deleted until you correct or remove it in storage. Tables and Export keep working.
- **Changes don't merge.** Each change reads the file again, applies itself and writes the whole
  file back. Two changes saved at the same moment can still overwrite each other: the last write
  wins.

The panel calls `/api/presets` (REST) or the `presets` tRPC router, both behind the sign-in.

### Drive and file storage

The Drive page browses the store chosen at `init` (`STORAGE.config.provider`): folders, uploads,
opening and downloading files, and deleting files or whole folders. The provider is fixed when
the panel is generated; switching to another one means generating again.

| Provider | Local development | Server settings (`.env`) |
| --- | --- | --- |
| `minio` | The `minio` service in `docker-compose.yml` | `MINIO_*` |
| `gcs` | The `fake-gcs-server` service in `docker-compose.yml` | `GCS_*`, plus Google credentials |
| `vercel-blob` | The pinned Vercel Blob emulator in `docker-compose.yml`, or a hosted store | `BLOB_READ_WRITE_TOKEN`, `VERCEL_BLOB_API_URL` |

Every Drive request and file goes through the panel's server, so storage credentials never reach
the browser. Deleting asks for confirmation, refuses the root folder and deletes a folder by its
exact path (`photos/` never touches `photos-old/`). If some files can't be deleted, Drive says how
many are left and shows them again. When the store can't be reached, the panel keeps running and
Drive reports what to fix.

#### Vercel Blob

A Blob store is created as **private** or **public** in the Vercel dashboard, and the panel must
be generated with the same access (`STORAGE.config.access`, asked by `init`):

- **Private** (default): files can only be opened through the signed-in panel. Drive never hands
  out a file URL that works without a session.
- **Public**: anyone with a file's URL can open it, without signing in. Drive also offers
  **Copy link** for each file. The link is built from the file's path and carries no token, so it
  stays the same when the file is replaced. Hosted Blob serves public files from a CDN, so a
  replaced file can take a short while to change for people who opened it before. Choose public
  only for files meant to be shared.

Drive keeps each file at the exact path you upload it to (no random suffix). Generated code and
anything you build on it should store that path, not a URL: `resolveFileUrl(path)` in
`lib/storage` turns it into the panel URL (private) or the direct URL (public) when needed, and
`isPrivateStorage()` tells server code which applies.

**With Docker** (`PANEL.config.docker`), `docker-compose.yml` runs a pinned Vercel Blob emulator
on `http://localhost:3100`, and the generated `.env` points the panel at it:

```bash
BLOB_READ_WRITE_TOKEN=vercel_blob_rw_emulator_local   # placeholder: the emulator checks no credentials
VERCEL_BLOB_API_URL=http://localhost:3100/api/blob
```

```bash
docker compose up -d vercel-blob
npm run dev
```

Files live in the `vercel_blob_data` Docker volume, so they survive `docker compose restart` and
`docker compose down`/`up`; `docker compose down -v` deletes them. The emulator is for local
development only: it doesn't enforce private access, so check access against a hosted store
before relying on it. It also ignores the version condition a replace depends on, so Drive
doesn't offer **Replace** on it (the panel refuses replaces whenever `VERCEL_BLOB_API_URL` is
set): rename the upload, or delete the existing file and upload again.

**Without Docker**, the generated `.env` has an empty `BLOB_READ_WRITE_TOKEN=`: paste the
read-write token of a hosted store (Vercel dashboard → Storage → your store → `.env.local`) and
start the panel. To use the emulator without the generated compose file, run the same image
yourself and add the `VERCEL_BLOB_API_URL` line above:

```bash
docker run -d -p 127.0.0.1:3100:3000 -e EMULATOR_BASE_URL=http://localhost:3100 \
  -v vercel_blob_data:/data \
  ghcr.io/payloadcms/vercel-blob-emulator:1.0.2@sha256:d46bfcb8d9023ac02409b5e647c07e95e939a83ac22721ae606cdb135e61342a
```

**Switching a generated panel from the emulator to a hosted store** takes only `.env`; no code
changes:

1. Delete the `VERCEL_BLOB_API_URL` line.
2. Set `BLOB_READ_WRITE_TOKEN` to the hosted store's read-write token (a store created with the
   panel's access, private or public).
3. Restart the panel (`npm run dev`, or redeploy). Environment variables are read at startup.

Files uploaded to the emulator stay in its Docker volume; they aren't copied to the hosted store.
Switching back is the reverse: restore the `VERCEL_BLOB_API_URL` line and the placeholder token.
When the panel is deployed on Vercel with the store connected to the project, Vercel provides
`BLOB_READ_WRITE_TOKEN` itself.

The token stays on the server: never put it in a `NEXT_PUBLIC_*` variable or commit `.env`.

#### Uploads

Drive refuses a file that already exists in the target folder instead of overwriting it. It shows
the existing file's size and date, and you can rename yours or replace the existing file. A replace
happens only if the existing file is still the version you saw; if it changed in the meantime, you
are shown the new version to review again. Each store enforces this itself (MinIO and hosted Blob
by ETag, GCS by generation), so two people replacing the same file can't overwrite each other.
Where the store can't enforce it (the local Vercel Blob emulator), replacing isn't offered.

Uploads pass through the panel's server, so each file has a size limit that Drive shows and
enforces before sending anything:

| Variable | Default | Limit |
| --- | --- | --- |
| `ACARAJE_UPLOAD_MAX_BYTES` | `4194304` (4 MiB) on Vercel Blob panels; none on MinIO and GCS | Largest file one upload may carry, in bytes. Vercel caps a function's request body at 4.5 MB, so raise it only when the panel runs on a server that accepts larger requests. A value that isn't a positive whole number makes uploads fail with an error naming the variable. |

#### Opening and downloading files

**Open** and **Download** go through `GET /api/drive/file?key=<path>`, which requires a signed-in
session on every provider (tRPC panels have this route too, since tRPC can't stream files).
Images, audio, video, PDF and plain text open in the browser; any other type, HTML and SVG
included, is always downloaded, so an uploaded page can't run inside the panel. On a public Blob
store, **Open** uses the file's direct URL instead.

### Run it

```bash
docker compose up -d # If you opted to use docker for development
npm run dev
```

Visit `http://localhost:3000/login` and log in with the username/password you chose (with Better
Auth, the first administrator's email or username and password).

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
list refreshes with its filters and sorting unchanged. The controls stay disabled while the batch
is being created, so one confirmation sends one request.

Duplication needs nothing added to your schema. It doesn't protect against retries, though: if the
response is lost and you duplicate again, a second batch is created. Check the list before trying
again.

A route protected in `acaraje-design.json` keeps its code, so a model whose `[id]` route (REST) or
handlers (tRPC) are protected doesn't get duplication until you adopt the regenerated code.

## Bulk Update

Bulk Update applies the same changes to several records of a model at once.

### What can be changed

Records are addressed by their `id` column, the same one the record pages use. A model without a
single `id` column that identifies one record (a composite primary key, say) can't be bulk
updated, and the panel says why.

Writable scalar and enum fields can be changed. The record's keys, relationships and foreign keys,
values the database writes itself (computed and identity columns, `@updatedAt`), the
`createdAt`/`updatedAt` timestamps, audit fields (`createdBy`, `deletedAt`, ...), credentials
(passwords, hashes, tokens, secrets), file fields and unsupported types (JSON, binary) are left
out. The server enforces this on every request, whatever the panel sends.

For each field, a bulk change either leaves it unchanged, sets a value (an empty string is a
value), or clears a nullable field to NULL. Values are read like Data Import's JSON values: whole
numbers for integer fields, `true`/`false` for booleans, ISO 8601 for dates and date-times, one of
the allowed values for enums, `#RRGGBB` for color fields. Date-only fields (SQL `DATE`, Prisma
`@db.Date`) also offer **Current date**: the date it is in your browser's time zone when you
review the update, resolved once for every record.

One update changes at most 100 records. Set `ACARAJE_BULK_UPDATE_MAX_RECORDS` in the panel's `.env`
to change that limit; every update runs in one transaction, so raise it only as far as your
database's lock and request timeouts allow.

The limit bounds every read too: a filter is read at most one record past it (records can start
matching while a review is read), and a retry's list of records is checked against it before the
database is queried.

### In the panel

The record table offers **Update N selected** next to Delete selected while records are checked
(across pages), and **Update by filter** beside the filters. Update by filter starts from a copy
of the table's active filters that you can change without touching the table's own; the search
box isn't part of it. Both open the same panel: add the fields to change, choose for each whether
to set a value, clear it to NULL (nullable fields) or use Current date (date-only fields), then
review. Fields that can't be changed in bulk are listed with the reason. When a model can't be
bulk updated at all, both actions are disabled, and hovering them says why.

The review lists every targeted record with its current and proposed values, and counts the
records that will change, already match and are excluded. When nothing would change, it says so
and offers to go back to the form. A filter that matches every record of the model asks you to
confirm that once more. The draft lasts while the panel is open: Back to edit keeps it, and
closing the panel discards it without changing the table's selection or filters.

### Review, then confirm

Every update starts with a review: the exact records it targets (your selection, or every record
the filter matches, across pages), their current values for the fields it writes, the proposed
values, and how many records would change, already match or are excluded. Nothing is written
until you confirm, and a confirmed update applies to exactly the reviewed records.

Confirm sends exactly the changes the review shows. If you edit the form while a review is loading,
that review is discarded when it arrives and you review again.

A confirmed update runs in one transaction, recorded in Audit Logs as an Update. Inside it, each
reviewed record is read again (and locked, on PostgreSQL and MySQL). The update stops, with
nothing written, when a record:

- no longer exists, or no longer matches the filter (records that started matching after the
  review are never included);
- changed since the review in a field the update writes (changes to other fields don't matter);
- would hold the same unique value as another record of the update;
- is refused by your own update rules (see below), or by a database constraint on its own
  statement;
- isn't updated by the database even though its statement succeeded: a trigger skipped it
  (PostgreSQL and SQLite triggers can; MySQL's can only fail the statement).

The update then names those records and leaves you to decide. When the database refuses the
update without naming a record, the whole update fails, and nothing is changed. Records that
already hold every value are skipped, so their timestamps and triggers aren't touched. If the
update uses **Current date** and local midnight passes before you confirm, it asks you to confirm
the new date first.

### After the update

A saved update shows how many records were updated, already matched or were excluded, with an
expandable list of every record and what happened to it. The table refreshes with the stored
values. After **Update N selected**, the updated and matching records leave the selection and the
excluded ones stay selected; canceling leaves the selection as it was.

The updated records are read back inside the same transaction. When the database stored a value
other than the one submitted (a trigger rewrote it, or the column's type changed it), the result
lists those records with the stored and submitted values side by side; they still count as updated.
The result names the table's triggers as the likely cause only when the last verified trigger catalog
lists enabled triggers that run on update for that table. The table is the one the database wrote,
as the database identifies it inside the update: on PostgreSQL its schema and exact name (`Employee`
and `employee` are different tables), on MySQL the current database (names compared as its
`lower_case_table_names` setting does), and on SQLite its name in any case. Otherwise, or when the
table can't be identified, it gives no cause.

The confirm button is disabled while the update is being sent, so one confirmation sends one
request. If the response is lost (the connection drops, or the server fails without answering), the
panel can't know whether the update was saved. It says so, reloads the records and reviews the
remaining differences afresh; nothing is sent again until you confirm that new review.

Both automatic re-reviews (after a lost response, and after midnight) stay within the records of the
review you confirmed: records that started matching the filter since are left out until you change
the filter, which starts a new update.

### When an update pauses

A paused update lists the records that stopped it, with their latest values next to the reviewed
and proposed ones. For each record you can exclude it, or give it its own value, a NULL clear or
**Leave unchanged** on any field the update writes. **Update remaining** excludes every listed
record at once. **Edit shared values** goes back to the form: the records' own values stay for
the fields still in the update, and those of a removed field are discarded.

Every retry is a new update: it is reviewed again (showing the latest values) and confirmed again
before anything is written, and it may find new conflicts. A retry stays within the records of the
first review, so records that start matching a filter later are never pulled in, and those that
stop matching are left out. Changing the filter starts over with a new target.

On MySQL, Bulk Update needs tables that can roll back a failed update (InnoDB). On a table using
another storage engine, it is unavailable and says why.

### Your own update rules

The panel's own checks (eligible fields, value types, the limit) always apply. To add rules of
your own, fill in `BULK_RULES` in the model's bulk handler (`app/api/crud/<Model>/route.ts`, or
`server/trpc/routers/crud/models/<Model>.ts` with tRPC) and protect that route in
`acaraje-design.json`. Its `checkRow` runs inside the update's transaction for every record the
update would change, before anything is written, and can refuse a record with a message:

```ts
const BULK_RULES: BulkUpdateRules | null = {
  checkRow: (tx, { id, before, changes }) =>
    Number(changes.salary) > 10_000 ? "Salaries over 10,000 need a director's approval" : null,
};
```

With REST, a model whose record route (`Product/[id]`) is protected but whose collection route
(`Product`) isn't may enforce rules of its own in its single-record update, which Bulk Update
would bypass. Its regenerated collection route sets `BULK_RULES` to `null`, which keeps Bulk
Update off for the model until you add those rules there. A protected route written before Bulk
Update existed doesn't offer it until you adopt the regenerated code.

## Audit Logs

Audit Logs records changes to the tables you choose, made from the panel or from anywhere else
(scripts, the seeder, other database clients), using database triggers. Capture is opt-in per
table and operation, and only the columns you select keep their values. Credentials (passwords,
hashes, tokens, secrets) and binary columns are never stored, even when selected, nor as part of
a record's key: a table whose primary key includes one can only be captured in Summary mode
without keys.

### Create the AuditLogs table first

Events are stored in a table named `AuditLogs` in your own database. Acaraje never creates or
migrates it: add the template for your project below to your schema and apply the migration
through your usual workflow (`prisma migrate dev` or `prisma db push` for Prisma; your SQL
migrations for raw SQL) **before configuring audit triggers**. The panel leaves the table out of
its record pages, CRUD APIs, seeder and `acaraje update schema`, so nobody edits the log from the
panel. Without it, the panel works as before.

Prisma, PostgreSQL:

```prisma
model AuditLog {
  id              Int      @id @default(autoincrement())
  occurredAt      DateTime @default(now()) @db.Timestamptz(3)
  tableName       String
  operation       String
  action          String?
  actor           String?
  source          String?
  captureMode     String
  affectedCount   Int
  payload         Json
  originalEventId Int?

  @@index([occurredAt, id], map: "audit_logs_occurred_at_id_idx")
  @@index([operation], map: "audit_logs_operation_idx")
  @@map("AuditLogs")
}
```

Prisma, MySQL:

```prisma
model AuditLog {
  id              Int      @id @default(autoincrement())
  occurredAt      DateTime @default(now()) @db.Timestamp(3)
  tableName       String
  operation       String
  action          String?
  actor           String? @db.Text
  source          String?
  captureMode     String
  affectedCount   Int
  payload         Json
  originalEventId Int?

  @@index([occurredAt, id], map: "audit_logs_occurred_at_id_idx")
  @@index([operation], map: "audit_logs_operation_idx")
  @@map("AuditLogs")
}
```

Prisma, SQLite (Prisma 5 has no `Json` type on SQLite, so the payload is stored as text):

```prisma
model AuditLog {
  id              Int      @id @default(autoincrement())
  occurredAt      DateTime @default(now())
  tableName       String
  operation       String
  action          String?
  actor           String?
  source          String?
  captureMode     String
  affectedCount   Int
  payload         String
  originalEventId Int?

  @@index([occurredAt, id], map: "audit_logs_occurred_at_id_idx")
  @@index([operation], map: "audit_logs_operation_idx")
  @@map("AuditLogs")
}
```

PostgreSQL:

```sql
CREATE TABLE "AuditLogs" (
  "id" INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "tableName" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "action" TEXT,
  "actor" TEXT,
  "source" TEXT,
  "captureMode" TEXT NOT NULL,
  "affectedCount" INTEGER NOT NULL,
  "payload" JSONB NOT NULL,
  "originalEventId" INTEGER
);

CREATE INDEX audit_logs_occurred_at_id_idx
  ON "AuditLogs" ("occurredAt", "id");

CREATE INDEX audit_logs_operation_idx
  ON "AuditLogs" ("operation");
```

MySQL:

```sql
CREATE TABLE `AuditLogs` (
  `id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `occurredAt` TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `tableName` VARCHAR(255) NOT NULL,
  `operation` VARCHAR(16) NOT NULL,
  `action` VARCHAR(64),
  `actor` TEXT,
  `source` VARCHAR(64),
  `captureMode` VARCHAR(16) NOT NULL,
  `affectedCount` INT NOT NULL,
  `payload` JSON NOT NULL,
  `originalEventId` INT,
  INDEX audit_logs_occurred_at_id_idx (`occurredAt`, `id`),
  INDEX audit_logs_operation_idx (`operation`)
) ENGINE=InnoDB;
```

SQLite:

```sql
CREATE TABLE "AuditLogs" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "occurredAt" TEXT NOT NULL DEFAULT
    (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  "tableName" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "action" TEXT,
  "actor" TEXT,
  "source" TEXT,
  "captureMode" TEXT NOT NULL,
  "affectedCount" INTEGER NOT NULL,
  "payload" TEXT NOT NULL CHECK (json_valid("payload")),
  "originalEventId" INTEGER
);

CREATE INDEX audit_logs_occurred_at_id_idx
  ON "AuditLogs" ("occurredAt", "id");

CREATE INDEX audit_logs_operation_idx
  ON "AuditLogs" ("operation");
```

Keep both indexes: one serves the newest-first list, the other lets every audit trigger find the
panel's context for its transaction without scanning the log. A table with other columns as well
still works; one that is missing any of these columns is
reported as incompatible and stays an ordinary table of your project. `occurredAt` stores an
absolute instant (MySQL's `TIMESTAMP` holds dates up to 2038). Retention and cleanup are yours:
the panel only reads the table.

### Capture triggers

The table only stores events. Changes are recorded once a table has capture triggers, which you
configure on the **Audit Triggers** page and install with the CLI (see
[Trigger Manager](#trigger-manager)). Until a table has its triggers, nothing about it is
recorded, and the viewer says that no table is being captured. The viewer lists the tables that
have capture triggers, recognised by their ownership marker whatever their names, as the trigger
catalog showed them when it was last read (it says when). Run `npx acaraje triggers sync` after
changing triggers outside the panel. Until the catalog has been read, the viewer says which tables
are captured is unknown.

On MySQL, foreign-key actions (`ON DELETE CASCADE`, `ON UPDATE CASCADE`, `SET NULL`) don't fire
triggers, so rows a cascade changes or deletes leave no event; only the change to the parent row
is recorded. PostgreSQL and SQLite record cascaded changes like any other.

### What an event holds

Each event records when it happened, the table, the database operation (`INSERT`, `UPDATE`,
`DELETE`), the panel action when the change came from the panel (`Create`, `Update`, `Delete`,
`Duplicate`, `Import`), who performed it and where it came from when that is known, the capture
mode, how many records it changed, and a JSON payload:

```json
{
  "version": 1,
  "fields": ["status"],
  "records": [
    { "key": { "id": "42" }, "before": { "status": "DRAFT" }, "after": { "status": "PUBLISHED" } }
  ]
}
```

- **Detailed** events keep every changed record: its primary key (as text) and the captured
  values. An insert keeps the initial values (`after`), a delete the last ones (`before`), and an
  update the before and after of each captured column that changed.
- **Summary** events keep the changed column names and the count, plus the records' keys only when
  the trigger is configured to store them.
- A column that appears with `null` was captured as null; a column that doesn't appear wasn't
  captured. An update that changed only columns you don't monitor is still recorded, with no
  values. An update that changes nothing is not. Values are compared exactly, whatever the
  column's collation, so changing only the letter case of a text is recorded.
- One change from the panel is one event per table and operation: a bulk delete of 300 records is
  a single `DELETE` event of 300, and a duplication or an import batch a single `INSERT` event. A
  change made outside the panel is one event per record.
- One event's payload is limited to 4 MiB. A panel change whose event would be larger is refused
  and rolled back, so nothing is changed, and the panel asks to make it again in smaller batches.
  On MySQL, `max_allowed_packet` must be larger (it is 64 MB by default on MySQL 8).

### Who made a change

Changes are recorded by the triggers installed on the tables you monitor, so nothing is captured
until they are configured. The panel tells those triggers who is acting: every create, update,
delete, duplicate and import runs in one transaction that records the action, the signed-in
account (its username, plus its user id with Better Auth) and `panel` as the source. That context
belongs to the transaction alone. It is gone when the transaction commits or rolls back, so a
change made later on the same database connection, or from outside the panel, has no action,
actor or source (unknown), never someone else's. When the panel can't verify a session, the
action and source are still recorded and the actor stays unknown. The seeder writes from
outside the panel, so its changes appear as external.

With Prisma on SQLite, the panel runs these write transactions one at a time: SQLite has a single
writer, and Prisma can't make one of its SQLite transactions wait for another, so concurrent
ones would fail.

### Reading the log

**Audit → Logs** in the sidebar's Data section lists the events newest first. Filter them, then open one to see who
made it, what was captured and, for events that store records, each record's values a page at a
time (a captured `null` is shown apart from a field that wasn't captured). Unknown actors and
sources are shown as unknown. The page only reads: retention and cleanup stay with you.

A record's page also has a **History** tab beside its details: a timeline of that record's
captured events, newest first, loaded when the tab opens and again when it is reopened, after a
save, or with **Refresh**; **Load more** reads earlier events. Each item is titled from the
record's own change ("Price updated", "Record created"), with the time in your time zone, who
made it and where it came from (or that they are unknown), and each field's value before and
after, labeled in words. A captured `null` reads differently from a value that wasn't captured,
long values and long lists of fields expand on request, and values are formatted the way the
table shows them. A record that took part in a Summary event shows that, with the fields the
whole batch changed listed separately. Every item links to its full event in Audit Logs, and the
tab links to all of the record's events there, which is also where the events of a deleted
record remain. The tab says so when capture isn't set up, the `AuditLogs` table isn't
compatible, the table isn't captured, the history can't be read, or the model's records can't be
identified in events.

The panel reads the log through read-only endpoints behind the panel session: `GET /api/audit`
and `GET /api/audit/<id>` in a REST panel, `audit.list` and `audit.event` in a tRPC one. The list
is newest first (the event id breaks ties) and paged with the `cursor` it returns. It can be
filtered by `table`, `operation`, `action`, `actor`, a period (`from`, `to`, ISO 8601) and
`record`: a primary key value (as text) that finds every event whose stored records include it,
bulk events included. A Summary event without keys has no records, so it appears in the list but
never in a record lookup. An event's detail returns its records a page at a time (`offset`,
`limit`). Credential values are never returned, in values or record keys, even if another
source stored them. An event whose payload can't be read (not JSON, or not in the contract's
shape) stays in the list with its metadata, its details marked unavailable, and never matches a
record lookup.

Each answer says whether capture is set up: `unconfigured` without an `AuditLogs` table,
`incompatible` (with the missing columns) when the table doesn't follow the contract, `ready`
otherwise. A `ready` answer also has `capture`: `{ status: "verified", inspectedAt, tables }`
with the tables that had capture triggers when the trigger catalog was last read (empty while
nothing is recorded), or `{ status: "unavailable", reason }` before it has been read. For older panels, the response also includes the same table names in `capturedTables`, or an empty list while the catalog is unavailable. The list reads only event metadata and changed field names. A record lookup has no
index of its own: it reads the payloads of the events the other filters leave, so on a large log
combine it with a table or a period.

A record's own history comes from `GET /api/audit/history?model=<Model>&id=<id>` (REST) or
`audit.history` (tRPC), behind the same session. It names the record the way its page does, and
the panel turns that into the table and primary key the triggers store (an integer id in its
canonical form, so `042` is record `42`). It returns only the events of that table whose stored
records have exactly that key, newest first and paged with `cursor` (20 events by default, at
most 50), and each event is cut down to that record on the server: a Detailed bulk event returns
only this record's values, never another record's, and a Summary event with keys only says that
the record took part, with the fields its whole batch changed listed apart. Summary events
without keys never appear. Credential values and field names are withheld, and field names are
the ones recorded with the event, even for fields no longer in the schema. Only the panel's
models are answered: another name is not found.

The history shows what the captured events can tell apart. A key can belong to more than one
record over time: a record can be deleted and its key used again, or its key changed and the old
one given to a new record, which leaves no deletion behind. So the history starts at the
record's own beginning, the newest of these for its key: its creation (an `INSERT`), the update
that moved it into the key, or a `DELETE` after which the key was used again (the history then
starts after it). When older events with the key exist, they belong to an earlier record: the
answer leaves them out and names where this record's history begins (`previousRecord`, with its
`boundary`: `creation`, `key-change` or `deletion`), and they stay in the global log. A key that
no captured event created, moved into or deleted shows every event with it. An update that
changed the record's key (when the key column is captured) is marked with the old key
(`keyChangedFrom`); older events are stored under that key and aren't followed. A model whose
records audit events can't identify (no primary key, a composite one, or a key column the
triggers never store) answers why (`unidentifiable`) instead of events. On MySQL this needs
8.0.17 or later (`JSON_OVERLAPS`).

## Trigger Manager

The **Triggers** page (sidebar, Schema) lists the triggers installed in your database, and
**Audit Triggers** (sidebar, Data → Audit → Triggers) the audit capture of each table. Both show the database's trigger catalog as last read. You review a
change in the panel, and the CLI applies it to the database, only after you confirm. The panel
never changes the database itself.

The guided editor refuses a MySQL edit that could reorder triggers for the same action or a capture change that names audit triggers in multiple PostgreSQL schemas. Use an explicit migration for those cases, then run `npx acaraje triggers sync`.

Guided apply on a Prisma panel requires its standard datasource with `url = env("DATABASE_URL")`. If your schema has a separate migration URL, use `prepare --prepare-only` and review the SQL in your own migration workflow.

### Reading the catalog

The catalog is read by `scripts/acaraje-triggers.ts`. The CLI runs it with your project's tsx,
through your panel's own client and `.env`; the CLI never connects to the database itself. It runs
one fixed `SELECT` on the catalog, so reading never fires a trigger or writes anything. The result
goes to `lib/parsed-triggers.ts`, which the pages read. That happens:

- during `acaraje init`;
- after every change `acaraje triggers` applies;
- whenever you run `npx acaraje triggers sync`.

If a read fails, the last verified state stays. If no read has succeeded yet, the pages say the
triggers are unavailable, never that there are none. Each page also explains what its database's
catalog can't show: MySQL, for instance, lists only the triggers on tables you hold the `TRIGGER`
privilege for.

Triggers Acaraje generated carry an ownership marker (`acaraje:managed-trigger`) in their SQL and
are shown as managed. Any other trigger is yours: its SQL is shown and kept exactly as installed.

### Changing a trigger

Changes can only be prepared while the panel runs in local development (`next dev`), against the
database in your `DATABASE_URL`. A deployed panel shows the triggers but refuses changes.

1. On **Triggers**, create, edit or remove a trigger. On PostgreSQL you can also give the
   function it runs. The review shows every statement that will run, and the triggers it was
   checked against. A function is dropped only when no other trigger uses it.
2. **Save for the CLI** writes the reviewed change to `.acaraje/trigger-proposals/<id>.json` and
   shows the command that prepares it. These files only carry a change to the CLI, so the folder
   keeps itself out of version control with its own `.gitignore`. Your project's `.gitignore` isn't
   touched.
3. Run `npx acaraje triggers prepare <id>`. The CLI reads the catalog again and refuses a change
   that no longer applies:
   - a proposal edited after it was saved;
   - a proposal for another panel, or for a database other than the one `DATABASE_URL` points to;
   - a trigger it changes that changed or disappeared since the review;
   - a new trigger holding a name it creates;
   - a function it drops or replaces that is now used by other triggers.

   If it refuses, review the change again in the panel.
4. Otherwise it writes the migration file:
   - in a Prisma project that keeps `prisma/migrations`, a Prisma migration
     (`<timestamp>_acaraje_triggers_<id>/migration.sql`), so every database that runs your
     migrations gets it;
   - otherwise a SQL file in `trigger-migrations/` next to your schema, to add to however you
     migrate your other databases.

   Then it asks whether to apply the change to the database it names. The answer defaults to no.
   `--prepare-only` writes the file without asking. `npx acaraje triggers apply <id>` applies a
   prepared change later, with the same checks and the same question.

When you confirm, the CLI checks the catalog once more and runs the statements:

- **Prisma panels:** through your project's `prisma db execute`. Afterwards it records the Prisma
  migration as applied (`prisma migrate resolve --applied`), so it doesn't run again on this
  database.
- **Raw SQL panels:** through `scripts/acaraje-triggers.ts`, with your Kysely client.

On PostgreSQL and SQLite the statements run in one transaction, so a failure changes nothing.
MySQL commits each trigger statement on its own, so a failure there can leave a change partly
applied.

The CLI then reads the catalog again and reports what it shows:

- **applied:** every expected change is there;
- **not applied:** the database still holds the previous triggers;
- **partly applied:** it lists what was confirmed and what is missing.

The pages show the triggers as they actually are, so review the change again from there.

### Changes made outside the panel

If you change triggers with SQL of your own (a migration you wrote, a statement run by hand), run:

```bash
npx acaraje triggers sync
```

It reads the catalog, updates the pages and lists the triggers added, changed and removed since
the last read, plus those the catalog shows only in part. It writes nothing to the database.

### Configuring audit capture

On **Audit Triggers**, **Configure capture** sets a table's capture:

- the operations to record;
- the columns whose values are kept;
- Detailed or Summary mode, and in Summary whether record keys are kept.

The `AuditLogs` table must exist first (see [Create the AuditLogs table
first](#create-the-auditlogs-table-first)). Saving, preparing and applying work as for any other
trigger. Disabling capture removes the table's capture triggers. Events already recorded always
stay.

Record History offers **Revert** when the event records enough information to verify that the
whole edit can be reversed. Older edits without capture coverage stay readable in History. To
record coverage for future edits, open **Configure capture** for the table and apply a new
migration with its existing Detailed update settings.

Eligible single-record creates, edits, and deletes offer **Undo** in the success notification.
The five-second window counts down while the notification is visible and pauses on hover or focus.
The issuing server process keeps the one-use ticket for up to 60 seconds. In a panel served by
multiple processes, the Undo request must reach the process that issued it.

Capture triggers record their settings, and a checksum of their SQL, in a comment in their own
definition (on PostgreSQL, in their function). That is how the page shows what is installed,
including triggers generated by a migration you applied yourself. How the page treats a table's
installed triggers:

- **SQL changed by hand:** if the checksum no longer matches, the triggers are kept as they are
  and shown as something the guided editor can't represent. You can still disable them.
- **Older or missing checksum:** older capture triggers show their settings marked as not verified.
  The current checksum preserves whitespace in quoted values and identifiers. Saving a change regenerates them from the settings shown.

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
| File storage | MinIO (S3-compatible), Google Cloud Storage or Vercel Blob |
| Fake data | `@faker-js/faker` |
| Auth | Signed session cookie with a single admin account in `.env`, or [Better Auth](#better-auth-optional) with accounts in your database |
| Notifications | Sonner |
| Testing | Vitest |

The CLI itself is a small Node/TypeScript tool built on `commander` (argument parsing),
`@clack/prompts` (interactive prompts), `ts-poet` (typed code generation), and `zod`
(prompt-answer validation), bundled with `tsup`.

## Environment Variables

See [`.env.example`](.env.example) at the repo root — most of those variables belong to the
*generated* project (copy them into its own `.env`, which `create-acaraje` also generates for
you pre-filled with the credentials and storage settings you chose).
