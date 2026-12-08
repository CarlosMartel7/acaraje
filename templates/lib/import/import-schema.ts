import { code, imp } from "ts-poet";

const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const buildImportSchema = imp("buildImportSchema@@/lib/import/metadata");

// Written to lib/import/import-schema.ts: every model's import metadata, derived once per server
// process from the generated parsed schema (the counterpart of lib/crud/filter-schema.ts).
// \`ledgerCollision\` (see importLedgerCollision in src/shared/import-ledger.ts) turns imports off.
const writeImportSchema = (ledgerCollision: string | null = null) =>
  ledgerCollision
    ? code`
/** Why no model takes imports: a project model takes the import ledger's name. */
const LEDGER_COLLISION = ${JSON.stringify(ledgerCollision)};

/** What Data Import may write to every model. */
export const importSchema = ${buildImportSchema}(${parsedSchema}, LEDGER_COLLISION);
`
    : code`
/** What Data Import may write to every model. */
export const importSchema = ${buildImportSchema}(${parsedSchema});
`;

export default writeImportSchema;
