import { code, imp } from "ts-poet";

const parsedRoutines = imp("parsedRoutines@@/lib/parsed-routines");

/**
 * lib/routines.ts: the Functions & Procedures endpoints' data (REST and tRPC), server-side only.
 * Only this file imports lib/parsed-routines.ts, whose definitions never reach the list or a client
 * bundle: the list leaves them out, and the detail serves one routine's at a time. Nothing here
 * queries the database: the routines are the ones the last catalog read published.
 */
export const writeRoutinesLib = () => code`
const snapshot: SchemaMetadata.RoutineSnapshot = ${parsedRoutines};

function summary({ definition, ...routine }: SchemaMetadata.Routine): Routines.Summary {
  return { ...routine, hasDefinition: definition !== null };
}

export function routineList(): Routines.ListData {
  if (snapshot.status === "unavailable") return snapshot;
  return {
    status: "verified",
    verifiedAt: snapshot.verifiedAt,
    dialect: snapshot.dialect,
    routines: snapshot.routines?.map(summary) ?? null,
    unavailable: snapshot.unavailable,
  };
}

/** One routine with its definition, or null when the published routines have none with this id. */
export function routineDetail(id: string): Routines.Detail | null {
  if (snapshot.status === "unavailable") return null;
  const routine = snapshot.routines?.find((r) => r.id === id);
  if (!routine) return null;
  return {
    routine,
    verifiedAt: snapshot.verifiedAt,
    dialect: snapshot.dialect,
    definitionUnavailable:
      routine.definition === null ? snapshot.unavailable.find((entry) => entry.section === "routine-definitions") ?? null : null,
  };
}
`;

export default writeRoutinesLib;
