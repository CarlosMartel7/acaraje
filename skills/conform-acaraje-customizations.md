# Conform Acaraje customizations

**Use this skill when** a developer changed their generated panel (business rules, routes,
handlers, screens) and wants to know whether the rest of the panel behaves consistently with those
changes, or wants help bringing it in line.

The developer owns their customizations. You scope the review to what they changed, verify it
against the actual code, report where behavior is inconsistent, and propose fixes. You edit
project code only after they approve.

## What must stay true

1. **The review is read-only.** Until the developer approves a change, don't edit files, write
   records, or change the database.
2. **The code is the evidence.** Check what the developer describes against the files, and say
   when the two disagree.
3. **Project-owned logic is preserved.** A fix keeps the developer's rules and code, and survives
   `npx acaraje update-schema`.
4. **Only the relevant reference guides.** Use the ones that match the change, not all of them.

## Steps

### 1. Ask what changed

Ask the developer which models, routes, rules and screens they changed, and what each change
should guarantee, for example: "An order over 10,000 needs an approver." Agree on the scope
before reading code.

### 2. Find the code

Read `acaraje-design.json` for the API layer, the ORM and `PANEL.config.routes.protected`. Then
locate the changes and the paths that write the affected models:

| Path | REST | tRPC |
|---|---|---|
| Create | `POST` in `app/api/crud/<Model>/route.ts` | `create` in `server/trpc/routers/crud/models/<Model>.ts` |
| Update | `PUT` in `app/api/crud/<Model>/[id]/route.ts` | `update` in the same handler file |
| Delete | `DELETE` in both route files above | `delete`, `deleteMany` and `deleteAll` in the same file |
| Duplicate | `POST` in `app/api/crud/<Model>/[id]/route.ts` | `duplicate` in the same file |
| Bulk Update | `PATCH` and `BULK_RULES` in `app/api/crud/<Model>/route.ts` | `bulkPreview`, `bulkUpdate` and `BULK_RULES` in the same file |
| Data Import | `app/api/import/[model]/preview/route.ts`, `app/api/import/[model]/commit/route.ts` and `lib/import/` | the same HTTP routes |

Duplication and Data Import insert records directly, so a rule added only to the create handler
doesn't reach them. Undo and Revert write earlier values back, and the seeder writes from outside
the panel. Use the project's history (`git log -p`) to tell the developer's edits from generated
code.

### 3. Check every path a rule should cover

For each rule in scope, decide which paths it must hold on, then use the matching reference:

- A create rule against Data Import: [`data-import-compatibility.md`](data-import-compatibility.md).
- An update rule against Bulk Update: [`integrate-bulk-update-rules.md`](integrate-bulk-update-rules.md).
- A change to a database view or trigger, prepared in the panel:
  [`prepare-database-change.md`](prepare-database-change.md).
- A custom form control or display: [`field-mapping.md`](field-mapping.md).
- Who may use the panel: [`configure-better-auth.md`](configure-better-auth.md).

Also check how the customization survives updates:

- A customized route file must be listed in `PANEL.config.routes.protected`, or
  `npx acaraje update-schema` regenerates it. A model name protects every route of the model;
  with REST, `<Model>/[id]` or `<Model>/options` protects one route.
- Edits to shared generated files (`lib/crud/`, `lib/import/`, `lib/export/`, `app/api/import/`,
  and so on) are replaced by the next update. A rule that several paths share belongs in a
  module of the project's own, such as `lib/rules/<model>.ts`, which the generator never writes.

### 4. Report

For each inconsistency, give:

- the rule, and a representative input that shows it;
- what each path does with that input, with file and line references;
- the files and rules that need to change, and how;
- how to validate the fix (a regression check that fails now and passes after).

Name the paths you checked that are consistent too. Then ask whether the developer wants you to
implement the changes, all or some.

### 5. Implement, if approved

1. Make only the approved changes. Keep the developer's logic; prefer calling one shared rule
   from every path over copying it.
2. Protect every route file you customize, adding it to `PANEL.config.routes.protected` (this
   was part of what the developer approved).
3. Validate with [`verify-generated-panel.md`](verify-generated-panel.md), including the
   regression checks from your report.
4. Report what you changed, file by file, and what you verified, separating checks that passed
   from checks that couldn't run.
