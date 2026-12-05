import { code, imp } from "ts-poet";

const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const buildImportSchema = imp("buildImportSchema@@/lib/import/metadata");

// Written to lib/import/import-schema.ts: every model's import metadata, derived once per server
// process from the generated parsed schema (the counterpart of lib/crud/filter-schema.ts).
const writeImportSchema = () => code`
/** What Data Import may write to every model. */
export const importSchema = ${buildImportSchema}(${parsedSchema});
`;

export default writeImportSchema;
