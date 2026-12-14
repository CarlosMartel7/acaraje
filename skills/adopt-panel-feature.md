# Adopt a panel feature

**Use this skill when** a developer wants a feature of a newer Acaraje version in a panel that
was generated before it existed.

`npx acaraje update-schema` keeps a panel in step with its schema, but it doesn't bring every
newer feature along: it doesn't change `package.json`, regenerate shared components, or touch
protected routes. You find the supported path for the feature, or work out the changes from a
freshly generated reference, explain them, and apply only what the developer approves.

## What must stay true

1. **The developer's panel keeps its customizations.** Local edits, protected routes and
   configuration are merged, never overwritten.
2. **Nothing is applied without approval.** Generating a reference, changing files, adding
   dependencies and running `update-schema` are each explained and approved first.
3. **A reference is generated outside the project**, in a separate folder, and never touches the
   developer's database.
4. **Only supported paths are promised.** If a feature has no update path, say what the manual
   merge involves instead of improvising one.

## Steps

### 1. Identify the panel

1. **Settings:** `acaraje-design.json` gives the ORM, the database provider (`DATABASE.config`;
   Prisma's comes from the schema's datasource), the API layer, authentication, storage and the
   protected routes. Confirm them from the files (`lib/prisma.ts` or `lib/db.ts`,
   `server/trpc/` for tRPC, `lib/auth/better-auth.ts` for Better Auth). If the file is missing,
   `npx acaraje design --init` can create it after the developer agrees.
2. **Version:** the panel doesn't record which Acaraje version generated it. Look for it in the
   project's history (the commit that generated or last updated the panel, a script or lockfile
   that pins `acaraje`), or ask. Without it, tell what the panel has from its files: for example
   `lib/import/` (Data Import), `lib/crud/bulk-records.ts` (Bulk Update), `lib/graph/` (Graph).
3. **Customizations:** `PANEL.config.routes.protected`, and the project's history of generated
   files. [`conform-acaraje-customizations.md`](conform-acaraje-customizations.md) explains how to
   scope them.
4. **The target version:** the one the developer wants, usually the latest
   (`npm view acaraje version`). Use it as `npx acaraje@<version>` and read its README.

### 2. Look for a supported path

Check the target version's README for the feature. Some features have one, for example:

| Feature | Supported path |
|---|---|
| Whiteboard | `npx acaraje whiteboard add` adds an instance to an existing panel. |
| Component Registry | `npx acaraje component add <id...>` installs components into `components/acaraje/`. |
| Graph Dial | The README's "Upgrading an existing Tree panel to Dial" steps. |
| Data Export | `update-schema` writes the route and `lib/export/`; the README says which dependency to install, and the Export button only comes with a new `init`. |
| A feature in a protected route | `update-schema` offers the regenerated code as a conflict copy in `acaraje-update-conflict/<Model>/` when the model changed; otherwise compare with a reference. |

If a supported path covers the feature, explain it, get approval, and follow it. Changes that go
through `update-schema` follow [`review-panel-update.md`](review-panel-update.md).

### 3. Generate a reference, when it helps

When there is no supported path, or it covers only part of the feature, propose a fresh
reference panel:

1. Create a separate folder outside the project. Copy the schema (at the same relative path) and
   an `acaraje-design.json` with the same ORM, provider, API layer, storage, panel name and
   relevant features.
2. Before running `npx acaraje@<version> init` there, tell the developer that it runs
   `npm install` and, with the `.env` account and Prisma, `prisma db push` against the reference's
   generated `.env`, which points to a local default database. Make sure that address reaches no
   database the developer cares about. A Better Auth reference needs a database it creates an
   administrator in, so use a disposable one, or compare the Better Auth files with a reference
   that uses the `.env` account.
3. Generate it once the developer agrees, then compare the files the feature involves and the
   dependencies in `package.json` (`diff -ru` on the relevant folders).

### 4. Explain the merge

Present one plan, file by file:

- **Add:** new files to copy as they are.
- **Merge:** files that differ from the panel's own, with the local edits to keep and how the
  new code fits around them.
- **Keep:** files to leave alone, such as `lib/graph/config.json`, which `update-schema` writes
  from the design.
- **Dependencies:** packages to add or raise, at the reference's versions.
- **Design and update:** keys to add to `acaraje-design.json`, and whether `update-schema` then
  has to run.
- **Validation:** how you'll check the feature works and nothing else regressed.

Wait for the developer's approval of the plan, or the parts of it they choose.

### 5. Apply and validate

Apply only the approved changes. Install dependencies with the project's package manager, then
validate with [`verify-generated-panel.md`](verify-generated-panel.md): the type check and build,
and the feature itself in the running panel. Report what you changed and what you verified, and
ask whether to delete the reference folder.
