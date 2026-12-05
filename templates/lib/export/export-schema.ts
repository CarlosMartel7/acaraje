import { code, imp } from "ts-poet";

const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const buildExportSchema = imp("buildExportSchema@@/lib/export/columns");

// Written to lib/export/export-schema.ts: every model's export columns, derived once per server
// process from the generated parsed schema. The CRUD table derives the same from /api/schemas.
const writeExportSchema = () => code`
/** Export columns for every model, shared by the export route. */
export const exportSchema = ${buildExportSchema}(${parsedSchema});
`;

export default writeExportSchema;
