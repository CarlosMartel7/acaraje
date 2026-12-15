# Review a panel update

**Use this skill when** a generated panel's schema or `acaraje-design.json` changed and the
developer wants to know what `npx acaraje update-schema` would do, or wants to apply it.

You run the dry run, explain its impact, and stop. The update itself is applied only after the
developer approves it, through the CLI's own migration and conflict questions. The README's
"Updating the panel after a schema change" section documents the command.

## What must stay true

1. **Reporting comes first, and then you stop.** Applying the update is a separate decision.
2. **The CLI's workflow applies the update.** Never copy generated files by hand, edit
   `lib/parsed-schema.ts`, or migrate the database outside the questions the CLI asks.
3. **A migration is approved on its own.** It changes the database: name which one, and run it
   only once the developer agrees.
4. **Project-owned code is pointed out, never lost silently.** Say which local edits the update
   would replace before it runs.

## Steps

### 1. Check the preconditions

Run everything from the generated project's root.

- `acaraje-design.json` exists. If it doesn't, `npx acaraje design --init` can create it from the
  project, but it writes the file: ask first, and review what it detected with the developer. It
  never replaces an existing file.
- `lib/parsed-schema.ts` exists: it is the schema the panel was generated from.
- `npm install` has run: Prisma commands use the project's own Prisma CLI.
- The git working tree is clean, or the developer knows it isn't, so the update's changes can be
  reviewed afterwards with `git diff`.

### 2. Run the dry run

```bash
npx acaraje update-schema --dry-run
```

It writes `dry-run.txt` and changes no other file and not the database. When the schema changed,
it may read the database to tell whether it already matches. If it stops before writing the
report (a mapping, graph
or Better Auth setting that no longer fits the schema, or a change the panel can't represent),
report the message: nothing was changed.

### 3. Explain the report

`dry-run.txt` has these sections. Explain each that isn't empty:

| Section | What to tell the developer |
|---|---|
| Detected schema changes | Each change and its severity. `[error]` lines block the update. |
| Routes to create, Routes to update | Generated for new models, regenerated for changed ones. |
| Routes to remove | Routes of removed models. Only files Acaraje generated are deleted; files the developer added stay. A renamed model is a removal plus an addition: renames are never guessed. |
| Protected routes preserved | Routes listed in `PANEL.config.routes.protected`, left byte for byte. |
| Protected route conflicts | A protected route whose model changed, was removed, or whose new location is taken. Its files stay; for a changed model, the update offers a copy of the regenerated code in `acaraje-update-conflict/<Model>/` to compare and adopt by hand. |
| Affected files | The files written, removed and kept. |
| Migration requirements | Whether the database must change first, and how: for Prisma, the project's migration script, `prisma migrate dev` or `prisma db push`; for pure SQL, a migration script from `package.json`, or the question whether it was already applied. |
| Warnings | Includes protected routes that match no route (often a typo). |
| Next command | What the CLI suggests next. |

Also check what the report doesn't cover:

- **Local edits the update would replace.** The update rewrites every file it generates whose
  content differs, apart from protected route files: the routes it lists, and shared files such as
  `lib/crud/`, `lib/import/`, `lib/export/`, `lib/seeder/`, `app/api/import/` and
  `app/api/export/`. Use the project's history (`git log -p -- <file>`) to find local edits in
  them. For each, propose protecting the route, or moving the logic into a module of the
  project's own, before updating.
- **Protected routes that fall behind.** A protected route keeps its old code, so it doesn't get
  new fields or newer generated features (such as Bulk Update or duplication) until the developer
  adopts the regenerated code.
- **Design-only changes.** New field mappings or graphs rewrite `lib/crud/field-mappings.ts` or
  `lib/graph/config.json`, even when the report shows no schema or route change.
- **Better Auth.** The update stops if `AUTH.config` changed, or a mapped model or field no longer
  fits (see [`configure-better-auth.md`](configure-better-auth.md)).

Then **stop**, and ask whether the developer wants to apply the update.

### 4. Apply, if approved

`npx acaraje update-schema` asks its own questions, each defaulting to no: whether to go on
without a dry run, whether to run the migration, and whether to write conflict copies (and
overwrite existing ones). Run it, or ask the developer to run it in their terminal if you can't
answer prompts. Answer each question only as the developer decided.

It stages and verifies the new files before applying them, and rolls back if applying fails. If it
stops, report its message: it says whether the panel or the database changed (a migration the
developer approved may already have run).

### 5. After the update

1. Report what the command printed: files written and removed, the migration, conflict copies.
   `dry-run.txt` is renamed to `old-dry-run.txt`.
2. Review `git diff` with the developer, especially local edits that were replaced.
3. Conflict copies in `acaraje-update-conflict/` are temporary: the developer adopts them by hand
   or deletes them.
4. Validate with [`verify-generated-panel.md`](verify-generated-panel.md).
