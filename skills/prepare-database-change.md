# Prepare a database change

**Use this skill when** a customization involves a View or Trigger change that the developer
reviewed and saved in the panel, and the change has to be prepared as a migration and perhaps
applied. It is a reference for
[`conform-acaraje-customizations.md`](conform-acaraje-customizations.md).

The panel never changes the database. In a panel started with `next dev`, **Save for the CLI**
writes the reviewed change as a proposal: `.acaraje/view-proposals/<id>.json` for a view,
`.acaraje/trigger-proposals/<id>.json` for a trigger or a table's audit capture. The CLI prepares
it as a migration and, as a separate step, applies it. The README's "Database Views" and "Trigger
Manager" sections document both.

## What must stay true

1. **Preparing and applying are separate decisions.** Preparing writes a migration file and
   changes no database. Applying needs its own explicit decision from the developer, after they
   saw what it runs and where.
2. **Proposals aren't edited.** The CLI refuses a proposal edited after it was saved. A change to
   it is reviewed again in the panel and saved as a new proposal.
3. **Credentials stay out of the conversation.** Name the target database by its dialect and
   name, never by its connection string.

## Steps

### 1. Identify the project and the database

Confirm you are in the generated project the proposal was saved from. The proposal's `target`
gives the dialect and the database name. The CLI compares it with the database `DATABASE_URL` in
`.env` points to, and refuses a proposal for another one: confirm with the developer that this is
the database they mean.

### 2. Review the proposal

Read the proposal file and explain:

- **What it changes:** a view created, edited or dropped (its columns added and removed, the
  views that read it); a trigger created, edited or removed, with the functions it creates,
  replaces or drops; or a table's audit capture enabled, changed or disabled, with its `effect`.
- **The statements** it runs, in order, and its `notes`.
- **Migration:** in a Prisma project with `prisma/migrations`, preparing writes a Prisma
  migration, so every database that runs the project's migrations gets it. Otherwise it writes a
  SQL file in `view-migrations/` or `trigger-migrations/` next to the schema, which the developer
  adds to how they migrate other databases.
- **Partial application:** on PostgreSQL and SQLite the statements run in one transaction, so a
  failure changes nothing. MySQL commits each statement on its own, so a failure can leave the
  change partly applied.
- **What else to commit:** for views, `lib/parsed-views.ts` and `acaraje.views.json` with the
  migration, since a deployed panel uses the ones it was built with.

Then ask whether to prepare it.

### 3. Prepare, if approved

```bash
npx acaraje views prepare <id> --prepare-only
npx acaraje triggers prepare <id> --prepare-only
```

Use the one for the proposal's kind. `--prepare-only` stops after writing the migration. Without
it, the command goes on to ask whether to apply, which belongs to step 4. The command reads the
database catalog (read-only) and refuses a change that no longer applies, for example because the
view or trigger changed since the review. Report a refusal as it is, and suggest reviewing the
change again in the panel.

Report the migration file it wrote, and the review points: the statements, the target, what
cascades or is dropped with it, and whether other databases need the migration too.

### 4. Apply, only after a separate decision

When the developer decides to apply it:

```bash
npx acaraje views apply <id>
npx acaraje triggers apply <id>
```

It checks the database again, shows the change, and asks for confirmation (default no). The
developer answers it, in their terminal if you can't answer prompts. Prisma projects run it with
`prisma db execute` and record the migration as applied. On Prisma, applying needs the schema's
standard datasource, with `url = env("DATABASE_URL")`; otherwise the developer applies the
prepared SQL through their own migration workflow.

Afterwards the CLI reads the catalog again and reports whether the change is applied, not applied
or partly applied. Report that outcome. If it couldn't read the catalog, run
`npx acaraje views sync` or `npx acaraje triggers sync` once the database is reachable.
