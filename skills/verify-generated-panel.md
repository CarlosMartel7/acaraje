# Verify a generated panel

**Use this skill when** checking a generated panel after it was installed, updated or changed,
including approved customization changes from the other guides.

You choose the checks that match what changed, run those the environment allows, and report each
outcome. Verified behavior and checks that couldn't run are reported apart, never blended.

## What must stay true

1. **Each check runs once.** Report its result as it came out. Don't rerun a check until it
   passes, and don't loop over it; if a check looks flaky, give the developer the command.
2. **Checks don't change the project's data.** Use test data the developer agrees to, and leave
   their records as they were. A check that would write to a shared or production database needs
   the developer's approval.
3. **Nothing is reported as verified without evidence.** Report what was run, the command, and
   its result.

## Steps

### 1. Inspect what is available

1. `package.json` scripts. Generated panels have `dev`, `build` and `start`, plus `db:*` scripts;
   the project may have added more.
2. Tests: generated panels include `vitest.config.mts` and Vitest, but no `test` script. Look for
   `*.test.ts` files of the project's own.
3. `acaraje-design.json`: the API layer, the ORM, the authentication mode and the panel name.
4. Whether the database and storage are reachable, from `.env` (never print its values) and the
   developer. Checks that need them can't run without them.

### 2. Choose the checks

| What changed | Checks |
|---|---|
| Any code | Types; the build |
| `npx acaraje update-schema` ran | Types; the build; a second `npx acaraje update-schema --dry-run` reports nothing to update |
| Routes, handlers or authentication | Authorization |
| A business rule | Its regression check, on every path it should hold (see [`conform-acaraje-customizations.md`](conform-acaraje-customizations.md)) |
| Field mappings or renderers | Create, edit and display (see [`field-mapping.md`](field-mapping.md)) |
| Dashboards from a Whiteboard | The checks in [`whiteboard-to-dashboard.md`](whiteboard-to-dashboard.md) |

### 3. Run them

- **Types:** `npx tsc --noEmit`.
- **Build:** `npm run build`. It must succeed and list the expected routes.
- **Tests:** `npx vitest run`, when the project has tests.
- **Generated routes:** after an update, `npx acaraje update-schema --dry-run` again. A second
  run reports that the panel already matches the schema. It rewrites `dry-run.txt`, so tell the
  developer, or remove the file if they prefer.
- **Authorization**, with `npm run dev`:
  - a request to a panel API, such as `GET /api/crud/<Model>`, without a session answers 401;
  - a panel page redirects to `/login` without a session;
  - with Better Auth, `npx tsx scripts/acaraje-auth.ts check` passes, and an account without an
    allowed access value gets 403.
- **Business rules:** each regression scenario, through each path in scope (form, API, Data
  Import, Bulk Update), with the outcomes expected.
- **Database changes:** after `views apply` or `triggers apply`, the outcome the CLI reported,
  and the page in the panel.

### 4. Report

List every check with its command and result:

| Check | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | Passed |
| Authorization | `GET /api/crud/Order` without a session | 401, as expected |
| Bulk rule | Bulk update of two orders | Not run: no database available |

Then sum up what is verified, what failed (with the error), and what couldn't run and why, with
the command the developer can run to check it themselves.
