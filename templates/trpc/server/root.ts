import { code, imp } from "ts-poet";

const graphRouter = imp("graphRouter@@/server/trpc/routers/graph");
const router = imp("router@@/server/trpc/init")
const crudRouter = imp("crudRouter@@/server/trpc/routers/crud")
const schemasRouter = imp("schemasRouter@@/server/trpc/routers/schemas")
const relationsRouter = imp("relationsRouter@@/server/trpc/routers/relations")
const routinesRouter = imp("routinesRouter@@/server/trpc/routers/routines")
const viewsRouter = imp("viewsRouter@@/server/trpc/routers/views")
const statsRouter = imp("statsRouter@@/server/trpc/routers/stats")
const seedRouter = imp("seedRouter@@/server/trpc/routers/seed")
const driveRouter = imp("driveRouter@@/server/trpc/routers/drive")
const triggersRouter = imp("triggersRouter@@/server/trpc/routers/triggers")
const auditRouter = imp("auditRouter@@/server/trpc/routers/audit")
const presetsRouter = imp("presetsRouter@@/server/trpc/routers/presets")
const viewChangesRouter = imp("viewChangesRouter@@/server/trpc/routers/view-changes")
const undoRouter = imp("undoRouter@@/server/trpc/routers/undo")

export const writeTrpcRoot = () => code`
/** Every generated router lives under server/trpc/routers/ — add your own next to them and
 *  register them here; the client picks them up through the AppRouter type automatically. */
export const appRouter = ${router}({
  crud: ${crudRouter},
  schemas: ${schemasRouter},
  relations: ${relationsRouter},
  routines: ${routinesRouter},
  views: ${viewsRouter},
  graph: ${graphRouter},
  stats: ${statsRouter},
  seed: ${seedRouter},
  drive: ${driveRouter},
  triggers: ${triggersRouter},
  audit: ${auditRouter},
  presets: ${presetsRouter},
  viewChanges: ${viewChangesRouter},
  undo: ${undoRouter},
});

export type AppRouter = typeof appRouter;
`;

export default writeTrpcRoot;
