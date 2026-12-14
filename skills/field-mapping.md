# Field mapping

**Use this skill when** reviewing which fields of a generated panel should get a file picker or a
color picker, or when a field would be better shown or edited with a renderer of the project's
own. It is stage 3 of [`run-acaraje.md`](run-acaraje.md), and works on any generated panel.

Two kinds of change come out of this review, and you propose them separately:

- **Mappings** in `FIELDS.config.mappings` of `acaraje-design.json`. The CLI generates their form
  controls, list cells and server checks. The README's "Mapped form fields" section documents
  every key.
- **Renderers**: code the developer owns, for a field that needs a display or an edit control no
  mapping provides.

## What must stay true

1. **Nothing changes before the developer approves it.** Propose first; edit after a yes.
2. **Existing mappings and custom code stay.** Add to `FIELDS.config.mappings`; change or remove
   an entry only when the developer asks.
3. **Only what the field and the version support.** Nothing is inferred from a field's name: a
   mapping is proposed only where the field can hold it.
4. **Regeneration goes through the CLI.** Apply mappings with `npx acaraje update-schema`, never
   by editing the generated `lib/crud/field-mappings.ts`.

## Steps

### 1. Read the current state

1. The schema, and `FIELDS.config.mappings` and `STORAGE.config` in `acaraje-design.json`.
2. The generated mappings in `lib/crud/field-mappings.ts` (`FIELD_MAPPINGS`).
3. The record form, `components/routes/crud/dynamic-form.tsx` (its `renderField`), and the
   controls in `components/routes/crud/fields/`.
4. The record list, `components/routes/crud/[model]/index.tsx` (its data column `cell`, which
   uses `MappedCell` for mapped fields and `formatCell` for the rest).
5. If the panel was customized, compare these files with the project's history, so you don't
   propose something that undoes local work.

### 2. Propose mappings

A mapping fits only where the field can hold its value:

| Mapping | Field it needs |
|---|---|
| `"kind": "file"`, one file | Text: `String` in Prisma, `TEXT`/`VARCHAR` in SQL. Stores the storage path. |
| `"kind": "file"`, `"multiple": true` | `Json` in Prisma, `JSON`/`JSONB` in SQL; a pure-SQL SQLite table may use `TEXT`. Stores an ordered list of paths. |
| `"kind": "color"` | Text. Stores `#rrggbb`. |

Never map the record's id, a foreign key or relation, an enum, a list field,
`createdAt`/`updatedAt`, a field mapped already, or a Better Auth model. For each candidate,
explain:

- why it looks like a file or a color, and what the developer should confirm (a text field named
  `image` may hold full URLs, which needs `"allowExternalUrls": true`);
- `media` (`image` previews, `document` shows a name and download link), and any
  `acceptedMimeTypes`, `maxSizeBytes` or `maxItems`;
- that files are picked from and uploaded to Drive, so they need the panel's storage to be
  reachable (colors don't). On Vercel Blob, uploads are limited to 4 MiB by default.

### 3. Recommend renderers, separately

Recommend a renderer only when project code would clearly benefit, such as money stored in cents,
Markdown, a rating, or a structured JSON value. For each, show where it would go:

- **Edit control:** a new component in `components/routes/crud/fields/`, used from `renderField`
  in `components/routes/crud/dynamic-form.tsx` for that `modelName` and `field.name`. The same
  form serves create, edit and Duplicate's **Edit before** (which turns mappings off with
  `useFieldMappings={false}`), so decide whether the renderer applies to all three.
- **Display:** the data column `cell` in `components/routes/crud/[model]/index.tsx`, next to
  `MappedCell`.

Say what a renderer doesn't do: it changes only the panel's screens. Server-side checks belong in
the model's create and update handlers (see
[`conform-acaraje-customizations.md`](conform-acaraje-customizations.md)), and Data Import, Bulk
Update and Export read the stored value as it is. These component files are written by
`npx acaraje init`, not by `npx acaraje update-schema`, so a renderer survives schema updates but
not a new `init`. Tell the developer to keep it in their own commits.

### 4. Apply what was approved

- **Mappings:** add the approved entries to `FIELDS.config.mappings`, then follow
  [`review-panel-update.md`](review-panel-update.md). The CLI checks every mapping against the
  schema and stops, naming the model, the field and the reason, if one doesn't fit. A
  mapping-only change may not appear in `dry-run.txt`, which lists schema and route changes; the
  update still rewrites `lib/crud/field-mappings.ts`.
- **Renderers:** write them only if the developer asks, keeping the generated behavior for every
  other field.

### 5. Validate

Following [`verify-generated-panel.md`](verify-generated-panel.md), run the type check, then, with
`npm run dev` and a reachable database and storage, check a representative model:

1. **Create:** choose a file (or a color) in the create form and save; the record stores the path
   (or lowercase `#rrggbb`).
2. **Edit:** replace or clear the value and save; a required field can't be cleared.
3. **Display:** the list shows the file name or the color swatch, and the edit form previews it.
4. **Server check:** saving an invalid value, such as a color that isn't `#RRGGBB` or a path that
   doesn't exist in storage, is refused with an issue for the field: a 422 with `fieldIssues`
   (REST), or an error with `data.fieldIssues` (tRPC).

Report each result, and which checks couldn't run and why.
