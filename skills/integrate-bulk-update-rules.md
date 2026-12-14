# Integrate Bulk Update rules

**Use this skill when** a model's single-record update has project-specific rules, and you need
to know whether Bulk Update applies them too, or to wire them in. It is a reference for
[`conform-acaraje-customizations.md`](conform-acaraje-customizations.md).

Bulk Update writes through its own transaction, not through the model's update handler. Rules of
the project's own reach it only through the model's `BULK_RULES`. The README's "Your own update
rules" section documents the hook.

## What must stay true

1. **The review is read-only** until the developer approves a change through
   [`conform-acaraje-customizations.md`](conform-acaraje-customizations.md).
2. **Bulk Update stays all or nothing.** A rule refuses records with a message; it never writes,
   and never lets part of an update through.

## Steps

### 1. Find the single-record rules

From `acaraje-design.json`, take the API layer and `PANEL.config.routes.protected`. Then read the
model's update path: `PUT` in `app/api/crud/<Model>/[id]/route.ts` (REST), or `update` in
`server/trpc/routers/crud/models/<Model>.ts` (tRPC). List the project's rules there and in the
modules it calls: validations, permission checks, value limits, rules that compare old and new
values or read other records.

### 2. Find the bulk hook

`BULK_RULES` is declared in the model's bulk handler:

- REST: `app/api/crud/<Model>/route.ts`, used by its `PATCH` handler.
- tRPC: `server/trpc/routers/crud/models/<Model>.ts`, used by `bulkPreview` and `bulkUpdate`.

Its value says where things stand:

- `{}`: Bulk Update is on, with no rules of the project's own.
- `{ checkRow: ... }`: rules are wired in; check that they match the single-record rules.
- `null`: Bulk Update is off for the model ("Bulk Update is off for `<Model>` until its custom
  update rules are added to its bulk handler (BULK_RULES)"). With REST, the CLI generates this when
  the record route (`<Model>/[id]`) is protected but the collection route (`<Model>`) isn't, since
  the record route may hold rules Bulk Update would bypass.

Also check that the file holding `BULK_RULES` is protected: with REST, that takes protecting the
whole model (`<Model>`); with tRPC, the model's handler file is protected by its name. Otherwise
`npx acaraje update-schema` regenerates it and the rules are lost.

### 3. Explain which rules belong in bulk

For each single-record rule, say whether it must also hold for every record of a bulk update, and
whether it does today. Bulk Update only changes writable scalar and enum fields, so rules about
keys, relations or file fields don't apply to it. A rule that needs the signed-in user or another
request detail needs a way to get it inside the handler: say so.

### 4. Propose the wiring

`checkRow` runs inside the update's transaction, once for every record the confirmed update would
change, before anything is written:

```ts
const BULK_RULES: BulkUpdateRules | null = {
  checkRow: (tx, { id, before, changes }) => checkOrderUpdate(tx, { id, before, changes }),
};
```

- `before` holds the record's current values and `changes` its new values, for the fields this
  update changes on that record only. A rule that needs other fields reads them through `tx` (the
  Prisma transaction client, or the Kysely transaction).
- Return a message to refuse the record, or `null` to accept it.
- Put the rule itself in a module of the project's own, such as `lib/rules/<model>.ts`, and call
  it from both the single-record update and `checkRow`, so the two paths can't drift apart.

### 5. Propose the check

Describe the expected batch outcome and how to see it. With two records, one that breaks the rule
and one that doesn't:

1. The review lists both; confirming refuses the update. Nothing is written, and the paused
   update names the refused record with the rule's message.
2. The database still holds both records' previous values.
3. Excluding the refused record (or **Update remaining**) updates the other one.

Then check the single-record update still refuses the same input. Leave the implementation to the
approved workflow in [`conform-acaraje-customizations.md`](conform-acaraje-customizations.md), and
its validation to [`verify-generated-panel.md`](verify-generated-panel.md).
