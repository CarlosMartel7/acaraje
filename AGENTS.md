# AGENTS.md

Guidance for AI agents working on Acaraje, a CLI that generates admin panels from a Prisma or
SQL schema.

## Skills

Task-specific instructions live in [`skills/`](skills/). Read the matching skill before starting
one of these tasks:

| Skill | Use when |
|---|---|
| [`skills/versioning.md`](skills/versioning.md) | Preparing a `develop` → `master` PR, or bumping, releasing or tagging a version |
| [`skills/public-registration.md`](skills/public-registration.md) | Adding public sign-up (self-registration) to a panel generated with Better Auth |
| [`skills/generate-whiteboard.md`](skills/generate-whiteboard.md) | Proposing dashboards from a panel's schema and drafting them as Whiteboard preview pages |
| [`skills/whiteboard-to-dashboard.md`](skills/whiteboard-to-dashboard.md) | Turning pages exported from a Whiteboard into real dashboards with the panel's data |
| [`skills/run-acaraje.md`](skills/run-acaraje.md) | Setting up Acaraje in a project for the first time, stage by stage, or resuming that setup |
| [`skills/first-run-setup.md`](skills/first-run-setup.md) | Preparing `acaraje-design.json` before the first `acaraje init`, including graphs |
| [`skills/configure-better-auth.md`](skills/configure-better-auth.md) | Configuring Better Auth sign-in and panel access for a new panel |
| [`skills/field-mapping.md`](skills/field-mapping.md) | Reviewing file and color field mappings, and custom field renderers |
| [`skills/review-panel-update.md`](skills/review-panel-update.md) | Explaining and applying `acaraje update-schema` after a schema or design change |
| [`skills/adopt-panel-feature.md`](skills/adopt-panel-feature.md) | Bringing a newer Acaraje feature into an existing panel |
| [`skills/conform-acaraje-customizations.md`](skills/conform-acaraje-customizations.md) | Reviewing a customized panel for consistency and fixing it with approval |
| [`skills/data-import-compatibility.md`](skills/data-import-compatibility.md) | Comparing custom create rules with Data Import preview and confirmation |
| [`skills/integrate-bulk-update-rules.md`](skills/integrate-bulk-update-rules.md) | Applying custom update rules to Bulk Update through `BULK_RULES` |
| [`skills/prepare-database-change.md`](skills/prepare-database-change.md) | Preparing, and separately applying, a View or Trigger proposal saved in the panel |
| [`skills/verify-generated-panel.md`](skills/verify-generated-panel.md) | Choosing and running checks on a generated panel, and reporting what was verified |

## Branches

- `develop` collects finished, reviewed work.
- `master` holds released versions. Each `develop` → `master` PR is one release
  (see [`skills/versioning.md`](skills/versioning.md)).

## Commits

Commit messages follow Conventional Commits with the area that changed most as the scope,
e.g. `feat(templates): ...`, `fix(cli): ...`. Mark breaking changes with `!`
(`feat(cli)!: ...`), because versioning depends on these prefixes.
