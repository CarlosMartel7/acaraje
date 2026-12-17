# Run Acaraje

**Use this skill when** a developer wants to set up Acaraje in a project for the first time, or
asks to continue a first-run setup that paused.

This is the entry point for a first run. It takes the developer through four stages, one at a
time:

```txt
first-run-setup
  → Confirm before installing
  → npx acaraje init
  → Confirm before starting field-mapping
  → field-mapping
  → Pause for manual Whiteboard work or generate-whiteboard
  → Once the drafts are ready, ask the developer to run whiteboard-to-dashboard
```

Each stage has its own guide. This guide decides which stage comes next, explains it, and waits.

## What must stay true

1. **One stage at a time, each confirmed.** Before a stage, say what it does, what it writes or
   runs, and what it needs from the developer. Start it only after an explicit yes. A yes covers
   the stage you presented, never the ones after it.
2. **A decline or a failure pauses the flow.** Stop there. Say what was done, what wasn't, and
   where to resume (see [Resume points](#resume-points)). Never skip to a later stage.
3. **Secrets stay with the developer.** Never ask for a password, token or database URL in the
   conversation, and never put one on a command line or in `acaraje-design.json`.
4. **Only what the installed version supports.** Check the commands before relying on them
   (step 1).

## Steps

### 1. Find the project and what is already there

1. Find the project root: the folder that holds the schema (`prisma/schema.prisma` or
   `database/schema.sql` by default) and, if there is one, `package.json`.
2. Look for an earlier installation:
   - `acaraje-design.json` without `lib/parsed-schema.ts`: setup started, but no panel was
     generated yet. Resume at stage 1 and review the file with the developer.
   - `lib/parsed-schema.ts` and `app/<panel>/`: a panel already exists, so this isn't a first
     run. Don't run `npx acaraje init` again: it rewrites the panel's files. Use
     [`review-panel-update.md`](review-panel-update.md) after a schema change, or
     [`adopt-panel-feature.md`](adopt-panel-feature.md) for a feature of a newer version. Resume
     this flow at stage 3 only if the developer asks.
3. Run `npx acaraje --help` and note the commands this version offers. The Whiteboard stage needs
   `whiteboard` and `component`. If the project pins a version, call every command as
   `npx acaraje@<version>`.
4. Check whether you can answer interactive terminal prompts. `npx acaraje init`,
   `npx acaraje design --init` and `npx acaraje update-schema` (without `--dry-run`) ask
   questions, and `init` asks for credentials. If you can't answer prompts, or a prompt asks for a
   secret, the developer runs the command in their own terminal and tells you how it ended.

### 2. Stage 1: first-run setup

Explain that you'll inspect the project and propose an `acaraje-design.json`, and that nothing is
written before they approve the design. On a yes, follow
[`first-run-setup.md`](first-run-setup.md). It calls
[`configure-better-auth.md`](configure-better-auth.md) when the developer chooses Better Auth, and
it ends with an approved design file in the project root.

### 3. Stage 2: install

Use a trusted local shell. Before asking, tell the developer what `npx acaraje init` will do in this project:

- It asks whether to use `acaraje-design.json`. The answer is **Yes**: the design from stage 1.
- With the `.env` account (`AUTH.config.mode` `"env"`), it asks for the admin username and
  password and writes them to `.env`. With Better Auth, it checks the live database and asks for
  optional administrator creation. Skip for existing administrators or use `npx acaraje auth create-admin` later.
- It generates the panel in the project root and writes `package.json`, `.env`, `tsconfig.json`,
  `proxy.ts` and other configuration files over any that exist. Stage 1 listed which of them
  the project already has.
- It runs `npm install` and, for Prisma, `prisma generate`. With the `.env` account and Prisma,
  it also runs `prisma db push`, which changes the database in the generated `.env` (a local
  default address).

Ask whether to run it now. On a yes, run `npx acaraje init`, or ask the developer to (step 1.4).

Then check the result before you propose the next stage:

1. The command ended with "Acaraje Admin is ready" and exit code 0.
2. `lib/parsed-schema.ts` and `app/<panel>/` exist, and `acaraje-design.json` now holds every
   setting, defaults included.
3. Note the warnings it printed. "unverified" schema metadata, or triggers it couldn't read, mean
   the database wasn't reachable. They aren't failures: a later `npx acaraje update-schema` or
   `npx acaraje triggers sync` reads the catalog once the database is reachable.
4. Run the type check from [`verify-generated-panel.md`](verify-generated-panel.md).

If `init` failed, report its message and pause. Common causes:

| What `init` reported | State | Next step |
|---|---|---|
| Problems in `acaraje-design.json` (invalid keys, or mappings, graphs or Better Auth settings that don't fit the schema) | Nothing generated | Fix the design with the developer (stage 1), then stage 2 again |
| Better Auth tables or columns missing | Better Auth files written (`lib/auth/better-auth.ts`, `scripts/acaraje-auth.ts`), no panel | [`configure-better-auth.md`](configure-better-auth.md), then stage 2 again |
| The first administrator's email or username already exists | No panel | Retry and skip account creation or choose unused identifiers |
| Panel generation failed after the administrator was created | Administrator exists, panel incomplete | Same as above, before running `init` again |
| `npm install` or a Prisma command failed | Panel files written, setup incomplete | Report the error, fix it with the developer, then stage 2 again |

Never delete generated files, `.env` or a created administrator without the developer's say-so.

### 4. Stage 3: field mapping

Ask whether to start it. Explain that you'll review which fields should get a file picker or a
color picker, and where a custom renderer would help, and that nothing changes before they
approve it. On a yes, follow [`field-mapping.md`](field-mapping.md).

### 5. Stage 4: pause for the Whiteboard

If `npx acaraje --help` lists `whiteboard` and `component`, explain the two ways to draft
dashboards, then pause:

- **By hand:** open `/<panel>/whiteboard` while `npm run dev` runs. If the panel has no instance
  (`PANEL.config.whiteboard` was `false` at `init`), `npx acaraje whiteboard add` adds one. The
  developer composes pages and uses **Export to Project**.
- **Generated:** [`generate-whiteboard.md`](generate-whiteboard.md) proposes dashboards from the
  schema and, once the developer approves them, drafts them as preview pages.

If the commands are missing, the installed version predates the Whiteboard. Tell the developer
that the Whiteboard needs a version with the Component Registry, that
[`adopt-panel-feature.md`](adopt-panel-feature.md) covers adding it later, and that the two
Whiteboard guides apply from then on.

Once the drafts are ready, ask the developer to run
[`whiteboard-to-dashboard.md`](whiteboard-to-dashboard.md) when they want real dashboards. Don't
start it yourself. The first run ends here.

## Resume points

When you pause, tell the developer the stage you reached, what is done, what is pending, and what
you need to continue. A later session finds the stage from the project:

| The project has | Resume at |
|---|---|
| No `acaraje-design.json` | Stage 1 |
| `acaraje-design.json`, no `lib/parsed-schema.ts` | Stage 1, to confirm the design is still what the developer wants, then stage 2 |
| A generated panel; mappings not reviewed yet (ask: this isn't recorded) | Stage 3 |
| A generated panel; mappings reviewed | Stage 4 |
| Pages exported to `app/<panel>/<instance>/<page>/page.tsx` | Done: the developer can run [`whiteboard-to-dashboard.md`](whiteboard-to-dashboard.md) |
