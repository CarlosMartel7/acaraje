import { code } from "ts-poet";

/**
 * lib/parsed-views.ts: the ordinary views the last catalog read found, with their output columns,
 * definitions and dependencies. Server-only: definitions must never reach a client bundle, so only
 * server code may import it. Published together with lib/parsed-schema.ts and lib/parsed-routines.ts.
 */
export const writeParsedViews = (state: SchemaMetadata.ViewSnapshot) => code`
export const parsedViews: SchemaMetadata.ViewSnapshot = ${state};
`;

export default writeParsedViews;
