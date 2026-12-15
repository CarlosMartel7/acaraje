import { code } from "ts-poet";

/**
 * lib/parsed-routines.ts: the stored functions and procedures the last catalog read found, with
 * their definitions. Server-only: only the Functions & Procedures routes import it, so definitions
 * never reach a client bundle. Published together with lib/parsed-schema.ts.
 */
export const writeParsedRoutines = (state: SchemaMetadata.RoutineSnapshot) => code`
export const parsedRoutines: SchemaMetadata.RoutineSnapshot = ${state};
`;

export default writeParsedRoutines;
