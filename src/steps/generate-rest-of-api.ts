import fs from 'fs'
import path from 'path'
import { ApiLayer } from '../shared/api-layer'
import writeSchemasRoute from '../../templates/api/schemas/route'
import writeRelationsRoute from '../../templates/api/relations/route'
import writeStatsRoute from '../../templates/api/stats/route'
import writeStats from '../../templates/lib/stats'
import writeSchemasRouter from '../../templates/trpc/routers/schemas'
import writeRelationsRouter from '../../templates/trpc/routers/relations'
import writeStatsRouter from '../../templates/trpc/routers/stats'
import writeTriggersRoute from '../../templates/api/triggers/route'
import writeTriggerDetailRoute from '../../templates/api/triggers/detail/route'
import writeTriggerProposalRoute from '../../templates/api/triggers/proposal/route'
import writeTriggerAuditRoute from '../../templates/api/triggers/audit/route'
import writeTriggersRouter from '../../templates/trpc/routers/triggers'
import writeSchemaMetadataLib from '../../templates/lib/schema-metadata'
import writeRoutinesLib from '../../templates/lib/routines'
import writeRoutinesRoute from '../../templates/api/routines/route'
import writeRoutineDetailRoute from '../../templates/api/routines/[id]/route'
import writeRoutinesRouter from '../../templates/trpc/routers/routines'
import writeViewCatalog from '../../templates/lib/views/catalog'
import writeViewFilters from '../../templates/lib/views/filters'
import writeViewRead from '../../templates/lib/views/read'
import writeViewExposure, { DEFAULT_VIEW_EXPOSURE, VIEW_EXPOSURE_FILE } from '../../templates/lib/views/exposure'
import writeViewManage from '../../templates/lib/views/manage'
import writeViewExposureRoute from '../../templates/api/views/exposure/route'
import writeViewsRoute from '../../templates/api/views/route'
import writeViewRowsRoute from '../../templates/api/views/rows/route'
import writeViewsRouter from '../../templates/trpc/routers/views'
import writeViewExport from '../../templates/lib/views/export'
import writeViewExportSource from '../../templates/lib/views/export-source'
import writeViewExportRoute from '../../templates/api/views/export/route'

export function generateRestOfApi(api: ApiLayer = "rest", baseDir: string = process.cwd()): void {
  // Shared by the Relations route of both API layers.
  fs.mkdirSync(path.join(baseDir, "lib"), { recursive: true })
  fs.writeFileSync(path.join(baseDir, "lib", "schema-metadata.ts"), writeSchemaMetadataLib().toString())
  fs.writeFileSync(path.join(baseDir, "lib", "stats.ts"), writeStats().toString())
  // The only importer of lib/parsed-routines.ts, for the Functions & Procedures endpoints of both layers.
  fs.writeFileSync(path.join(baseDir, "lib", "routines.ts"), writeRoutinesLib().toString())
  // Database Views: lib/views/catalog.ts is the only importer of lib/parsed-views.ts; read.ts reads a
  // page of rows through lib/views/database.ts (written by generate-crud, which knows the client).
  const viewsDir = path.join(baseDir, "lib", "views")
  fs.mkdirSync(viewsDir, { recursive: true })
  fs.writeFileSync(path.join(viewsDir, "catalog.ts"), writeViewCatalog().toString())
  fs.writeFileSync(path.join(viewsDir, "filters.ts"), writeViewFilters().toString())
  fs.writeFileSync(path.join(viewsDir, "read.ts"), writeViewRead().toString())
  fs.writeFileSync(path.join(viewsDir, "exposure.ts"), writeViewExposure().toString())
  fs.writeFileSync(path.join(viewsDir, "manage.ts"), writeViewManage().toString())
  // A view page's export: a file download is a plain HTTP route in both API layers, reading through
  // lib/export (written by generate-crud) and lib/views.
  fs.writeFileSync(path.join(viewsDir, "export-source.ts"), writeViewExportSource().toString())
  fs.writeFileSync(path.join(viewsDir, "export.ts"), writeViewExport().toString())
  const viewExportDir = path.join(baseDir, "app", "api", "views", "export")
  fs.mkdirSync(viewExportDir, { recursive: true })
  fs.writeFileSync(path.join(viewExportDir, "route.ts"), writeViewExportRoute().toString())
  // The project's removed-page choices: created once, then only the local panel changes it.
  const exposureFile = path.join(baseDir, VIEW_EXPOSURE_FILE)
  if (!fs.existsSync(exposureFile)) fs.writeFileSync(exposureFile, DEFAULT_VIEW_EXPOSURE)

  if (api === "trpc") {
    const routersDir = path.join(baseDir, "server", "trpc", "routers")
    fs.mkdirSync(routersDir, { recursive: true })

    const routerFiles: Record<string, () => { toString(): string }> = {
      "schemas.ts": writeSchemasRouter,
      "relations.ts": writeRelationsRouter,
      "routines.ts": writeRoutinesRouter,
      "views.ts": writeViewsRouter,
      "stats.ts": writeStatsRouter,
      "triggers.ts": writeTriggersRouter,
    }
    for (const [fileName, write] of Object.entries(routerFiles)) {
      fs.writeFileSync(path.join(routersDir, fileName), write().toString())
    }
    return
  }

  const apiDir = path.join(baseDir, "app", "api")

  const routeFiles: Record<string, () => { toString(): string }> = {
    schemas: writeSchemasRoute,
    relations: writeRelationsRoute,
    routines: writeRoutinesRoute,
    views: writeViewsRoute,
    stats: writeStatsRoute,
    triggers: writeTriggersRoute,
    "triggers/detail": writeTriggerDetailRoute,
    "triggers/proposal": writeTriggerProposalRoute,
    "triggers/audit": writeTriggerAuditRoute,
  }

  for (const [routeName, write] of Object.entries(routeFiles)) {
    const routeDir = path.join(apiDir, routeName)
    fs.mkdirSync(routeDir, { recursive: true })
    fs.writeFileSync(path.join(routeDir, "route.ts"), write().toString())
  }
  const routineDir = path.join(apiDir, "routines", "[id]")
  fs.mkdirSync(routineDir, { recursive: true })
  fs.writeFileSync(path.join(routineDir, "route.ts"), writeRoutineDetailRoute().toString())
  const viewRowsDir = path.join(apiDir, "views", "rows")
  fs.mkdirSync(viewRowsDir, { recursive: true })
  fs.writeFileSync(path.join(viewRowsDir, "route.ts"), writeViewRowsRoute().toString())
  const viewExposureDir = path.join(apiDir, "views", "exposure")
  fs.mkdirSync(viewExposureDir, { recursive: true })
  fs.writeFileSync(path.join(viewExposureDir, "route.ts"), writeViewExposureRoute().toString())
}
