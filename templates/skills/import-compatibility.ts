export const IMPORT_COMPATIBILITY_SKILL = `---
name: acaraje-import-compatibility
description: Review a generated Acaraje panel for project-specific create rules that Data Import preview or confirmation misses. Use when auditing Data Import after customization or planning a change to record creation.
---

# Review Data Import compatibility

Work from the generated panel root. Review files first and leave project code and database records untouched unless the developer approves a change. The developer owns project-specific rules and their verification.

1. Select the affected model and look up the API layer and ORM in \`acaraje-design.json\`. Confirm them from the actual files if the panel was moved or customized.
2. Trace the create form, its submit hook, and the server write. For REST, start at \`app/api/crud/<Model>/route.ts\`. For tRPC, follow the CRUD router under \`server/trpc/routers/crud/\` to its model handler. Follow project-owned validators, permission checks, normalization, defaults, side effects, and database constraints that affect the write.
3. Trace \`app/api/import/<Model>/preview/route.ts\` and \`app/api/import/<Model>/commit/route.ts\`. Both API modes use these HTTP routes for imports. Follow \`lib/import/validate.ts\`, \`lib/import/commit.ts\`, and the generated adapter in \`lib/import/store.ts\`. Check Prisma delegates or Kysely inserts as appropriate. The confirmation path revalidates rows and writes the accepted batch in a transaction.
4. For each project-specific rule that should apply to imported rows, compare what happens for the same input in all three paths. Distinguish frontend-only rules, server enforcement, and rules enforced independently by the database. Give file and line references, a representative input, and the outcomes supported by the code. Flag cases where the behavior depends on a live database or missing context.
5. Propose the smallest correction for review. When a rule belongs in both flows, suggest sharing it at the server validation boundary. Preserve a read-only preview, server-side revalidation, create authorization, and the atomic and retry-safe import commit. Include a focused regression check that shows the current mismatch and the intended outcomes. For a stock panel, report that no customization-related mismatch was found and name the paths inspected.

For example, if an invoice reference is required for one category in single-record creation, use an input in that category with the reference omitted. If Import currently accepts it, propose a shared rule so preview rejects the row with a field message and confirmation cannot write it. Also check that a valid row still imports.
`;
