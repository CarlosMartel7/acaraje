import fs from 'fs'
import path from 'path'
import { code } from 'ts-poet'
import * as P from '../../templates/api/crud/[model]/prisma'
import * as P_id from '../../templates/api/crud/[model]/id/prisma'
import * as P_Opt from '../../templates/api/crud/[model]/options/prisma'
import * as S from '../../templates/api/crud/[model]/sql'
import * as S_id from '../../templates/api/crud/[model]/id/sql'
import * as S_Opt from '../../templates/api/crud/[model]/options/sql'
import writeLibCrudFilters from '../../templates/lib/crud/resolve-filters'
import writePrismaFilters from '../../templates/lib/crud/prisma-filters'
import writeKyselyFilters from '../../templates/lib/crud/kysely-filters'
import writeFilterSchema from '../../templates/lib/crud/filter-schema'
import writePageSize from '../../templates/lib/crud/page-size'
import writeBuildFormSchema from '../../templates/lib/crud/build-form-schema'
import writeFieldMappings from '../../templates/lib/crud/field-mappings'
import writeFieldValues from '../../templates/lib/crud/field-values'
import writeFieldWrites from '../../templates/lib/crud/field-writes'
import writeDuplication from '../../templates/lib/crud/duplication'
import writeDuplicateRecords from '../../templates/lib/crud/duplicate-records'
import writePrismaDuplication from '../../templates/lib/crud/prisma-duplication'
import writeKyselyDuplication from '../../templates/lib/crud/kysely-duplication'
import writeBulkUpdate from '../../templates/lib/crud/bulk-update'
import writeBulkRecords from '../../templates/lib/crud/bulk-records'
import writeBulkDraft from '../../templates/lib/crud/bulk-draft'
import writePrismaBulkUpdate from '../../templates/lib/crud/prisma-bulk-update'
import writeKyselyBulkUpdate from '../../templates/lib/crud/kysely-bulk-update'
import writeReversals from '../../templates/lib/crud/reversals'
import writePrismaReversals from '../../templates/lib/crud/prisma-reversals'
import writeKyselyReversals from '../../templates/lib/crud/kysely-reversals'
import writeUndo, { writeUndoContract, writeUndoRedeem, writeUndoRoute, writeUndoRouter } from '../../templates/lib/crud/undo'
import writeExportColumns from '../../templates/lib/export/columns'
import writeExportSchema from '../../templates/lib/export/export-schema'
import writeExportRequest from '../../templates/lib/export/request'
import writePrismaExportRows from '../../templates/lib/export/prisma-rows'
import writeKyselyExportRows from '../../templates/lib/export/kysely-rows'
import writeExportValues from '../../templates/lib/export/values'
import writeExportCsv from '../../templates/lib/export/csv'
import writeExportJson from '../../templates/lib/export/json'
import writeExportXlsx from '../../templates/lib/export/xlsx'
import writeExportDownload from '../../templates/lib/export/download'
import writeExportBudget from '../../templates/lib/export/budget'
import writeExportRead from '../../templates/lib/export/read'
import writeExportRoute from '../../templates/api/export/[model]/route'
import writeRecordIds, { recordIdKind } from '../../templates/lib/crud/record-ids'
import writeKyselyWrites from '../../templates/lib/crud/kysely-writes'
import writeViewDatabase from '../../templates/lib/views/database'
import { catalogDialect } from '../metadata/dialect'
import writePrisma from '../../templates/lib/prisma'
import writeDbClient from '../../templates/lib/db'
import writeModelStore from '../../templates/lib/model-store'
import writeEnumValues from '../../templates/lib/enum-values'
import writeImportMetadata from '../../templates/lib/import/metadata'
import writeImportSchema from '../../templates/lib/import/import-schema'
import writeImportLedger from '../../templates/lib/import/ledger'
import writeImportParse from '../../templates/lib/import/parse'
import writeImportMapping from '../../templates/lib/import/mapping'
import writeImportUpload from '../../templates/lib/import/upload'
import writeImportValues from '../../templates/lib/import/values'
import writeImportValidate from '../../templates/lib/import/validate'
import writeImportStore from '../../templates/lib/import/store'
import writeImportCommit from '../../templates/lib/import/commit'
import writeImportClient from '../../templates/lib/import/client'
import writeImportPreviewRoute from '../../templates/api/import/[model]/preview/route'
import writeImportCommitRoute from '../../templates/api/import/[model]/commit/route'
import writeImportInfoRoute from '../../templates/api/import/[model]/route'
import writeAuditContract from '../../templates/lib/audit/contract'
import { writeAuditActor, writeAuditContext } from '../../templates/lib/audit/context'
import { writeAuditDatabase, writeAuditQueries } from '../../templates/lib/audit/queries'
import writeAuditTriggers from '../../templates/lib/audit/triggers'
import { writeAuditEventRoute, writeAuditListRoute, writeRecordHistoryRoute, writeRestoreRoute } from '../../templates/api/audit/routes'
import writeAuditRestorePlan from '../../templates/lib/audit/restore-plan'
import writeAuditRestore from '../../templates/lib/audit/restore'
import writeAuditRecordHistory from '../../templates/lib/audit/record-history'
import writeAuditRouter from '../../templates/trpc/routers/audit'
import writeCrudTypes from '../../templates/trpc/routers/crud/types'
import writeCrudRouter from '../../templates/trpc/routers/crud/index'
import writePrismaCrudHandlers from '../../templates/trpc/routers/crud/prisma'
import writeKyselyCrudHandlers from '../../templates/trpc/routers/crud/sql'
import { ApiLayer } from '../shared/api-layer'
import { FieldMapping } from '../shared/design-config'
import { importLedgerCollision } from '../shared/import-ledger'

// The project's database client singleton: lib/prisma.ts, or lib/db.ts built for the SQL provider.
// Better Auth panels also need it before the rest of the panel exists, to check the database.
export function generateDatabaseClient(
  orm: "prisma" | "pure-sql",
  dbProvider: "postgresql" | "mysql" | "sqlite" | undefined,
  baseDir: string = process.cwd(),
): void {
  const libDir = path.join(baseDir, "lib")
  fs.mkdirSync(libDir, { recursive: true })
  if (orm === "prisma") {
    fs.writeFileSync(path.join(libDir, "prisma.ts"), writePrisma().toString())
  } else {
    fs.writeFileSync(path.join(libDir, "db.ts"), writeDbClient(dbProvider!).toString())
  }
}

export function generateCRUD(
  schema: PrismaSchema.ParsedSchema,
  orm: string,
  api: ApiLayer = "rest",
  baseDir: string = process.cwd(),
  // FIELDS.config.mappings from acaraje-design.json, already checked against `schema`.
  fieldMappings: FieldMapping[] = [],
  // PANEL.config.routes.protected: routes update-schema keeps, whose custom rules generated code
  // must not bypass (see bulkRulesPending).
  protectedRoutes: string[] = [],
): void {
  if (orm !== "prisma" && orm !== "pure-sql") {
    throw new Error(`CRUD generation for orm "${orm}" is not implemented yet`);
  }

  // Shared by both the prisma.ts and sql.ts route flavors (filter/sort rules, form validation) —
  // written once under lib/crud/, matching the "@/lib/crud/resolve-filters" and
  // "@/lib/crud/build-form-schema" imports both the API routes and crud components use. The ORM
  // adapter that compiles those rules into a query (prisma-filters.ts / kysely-filters.ts) is
  // written below, only for the client the project actually uses.
  const libDir = path.join(baseDir, "lib")
  const libCrudDir = path.join(libDir, "crud")
  fs.mkdirSync(libCrudDir, { recursive: true })
  fs.writeFileSync(path.join(libCrudDir, "resolve-filters.ts"), writeLibCrudFilters().toString())
  // Derived from lib/parsed-schema.ts, which generate-seeder writes alongside on init and update.
  fs.writeFileSync(path.join(libCrudDir, "filter-schema.ts"), writeFilterSchema().toString())
  // How many rows a list page holds: the tables' options and the list endpoints' bound.
  fs.writeFileSync(path.join(libCrudDir, "page-size.ts"), writePageSize().toString())
  fs.writeFileSync(path.join(libCrudDir, "build-form-schema.ts"), writeBuildFormSchema().toString())
  // The dedicated controls (file pickers, color pickers) mapped fields get, read by the record
  // forms and by the server's write validation.
  fs.writeFileSync(path.join(libCrudDir, "field-mappings.ts"), writeFieldMappings(fieldMappings).toString())
  fs.writeFileSync(path.join(libCrudDir, "field-values.ts"), writeFieldValues().toString())
  // Checks mapped values (file references, colors) on every create and update. Prisma takes a
  // multiple field's array as is; Kysely gets its JSON text.
  fs.writeFileSync(path.join(libCrudDir, "field-writes.ts"), writeFieldWrites(orm === "prisma" ? "native" : "text").toString())
  // Record duplication policy, shared by the duplicate handlers and the table's duplicate controls.
  fs.writeFileSync(path.join(libCrudDir, "duplication.ts"), writeDuplication().toString())
  fs.writeFileSync(path.join(libCrudDir, "duplicate-records.ts"), writeDuplicateRecords().toString())
  // Bulk Update policy (eligible fields, record identity, value checks, the per-attempt limit),
  // shared by the bulk handlers and the table's Bulk Update panel.
  fs.writeFileSync(path.join(libCrudDir, "bulk-update.ts"), writeBulkUpdate().toString())
  fs.writeFileSync(path.join(libCrudDir, "bulk-records.ts"), writeBulkRecords().toString())
  // The Bulk Update panel's draft, turned into the request the bulk handlers check.
  fs.writeFileSync(path.join(libCrudDir, "bulk-draft.ts"), writeBulkDraft().toString())
  // Record Restoration: the inverse of one record's change, run by the client's adapter below.
  fs.writeFileSync(path.join(libCrudDir, "reversals.ts"), writeReversals().toString())
  // Short-lived Undo of single-record writes: kept in server memory, redeemed with the project's
  // client. Redemption is a plain route (REST) or crud.redeemUndo (tRPC).
  fs.writeFileSync(path.join(libCrudDir, "undo-contract.ts"), writeUndoContract().toString())
  fs.writeFileSync(path.join(libCrudDir, "undo.ts"), writeUndo().toString())
  fs.writeFileSync(
    path.join(libCrudDir, "undo-redeem.ts"),
    writeUndoRedeem(orm, (schema.datasource?.provider ?? "postgresql") as "postgresql" | "mysql" | "sqlite").toString(),
  )
  // Data export: which columns each model exports, derived from lib/parsed-schema.ts like the
  // filter schema, so `acaraje update schema` keeps them in step with the schema.
  const libExportDir = path.join(libDir, "export")
  fs.mkdirSync(libExportDir, { recursive: true })
  fs.writeFileSync(path.join(libExportDir, "columns.ts"), writeExportColumns().toString())
  fs.writeFileSync(path.join(libExportDir, "export-schema.ts"), writeExportSchema().toString())
  fs.writeFileSync(path.join(libExportDir, "request.ts"), writeExportRequest().toString())
  fs.writeFileSync(path.join(libExportDir, "values.ts"), writeExportValues().toString())
  fs.writeFileSync(path.join(libExportDir, "budget.ts"), writeExportBudget().toString())
  fs.writeFileSync(path.join(libExportDir, "read.ts"), writeExportRead().toString())
  fs.writeFileSync(path.join(libExportDir, "csv.ts"), writeExportCsv().toString())
  fs.writeFileSync(path.join(libExportDir, "json.ts"), writeExportJson().toString())
  fs.writeFileSync(path.join(libExportDir, "xlsx.ts"), writeExportXlsx().toString())
  fs.writeFileSync(path.join(libExportDir, "download.ts"), writeExportDownload().toString())
  // Also needed by the seed route ("@/lib/enum-values") — written here since generate-crud
  // always runs and always writes lib/ unconditionally, giving it one source of truth.
  fs.writeFileSync(path.join(libDir, "enum-values.ts"), writeEnumValues().toString())

  // The prisma.ts and sql.ts route flavors each expect a different client singleton
  // ("@/lib/prisma" vs "@/lib/db") — only write the one that matches what was actually picked.
  // lib/model-store.ts wraps that same client for the Stats and Seeder code (written by
  // generate-rest-of-api and generate-seeder), which imports only "@/lib/model-store" and so
  // never needs to know which client the project uses.
  // Converts ids to each model's id type: used by the Prisma REST routes, and by duplication
  // (lib/crud/duplicate-records.ts), which both ORMs share.
  fs.writeFileSync(path.join(libCrudDir, "record-ids.ts"), writeRecordIds().toString())
  // The Kysely filter adapter: pure-SQL lists, and every panel's Database Views pages (Kysely ships
  // in every panel; Prisma panels run the queries it builds through $queryRawUnsafe).
  fs.writeFileSync(path.join(libCrudDir, "kysely-filters.ts"), writeKyselyFilters().toString())
  // How the Database Views pages reach the database, with the project's own client. A provider
  // without a catalog dialect (init rejects it right after generating) never lists a view, so the
  // PostgreSQL fallback the other dialect-specific files use only keeps the module compiling.
  fs.mkdirSync(path.join(libDir, "views"), { recursive: true })
  fs.writeFileSync(
    path.join(libDir, "views", "database.ts"),
    writeViewDatabase(orm, catalogDialect(schema.datasource?.provider) ?? "postgresql").toString(),
  )
  if (orm === "prisma") {
    generateDatabaseClient("prisma", undefined, baseDir)
    fs.writeFileSync(path.join(libCrudDir, "prisma-filters.ts"), writePrismaFilters().toString())
    fs.writeFileSync(path.join(libCrudDir, "prisma-duplication.ts"), writePrismaDuplication().toString())
    fs.writeFileSync(path.join(libCrudDir, "prisma-bulk-update.ts"), writePrismaBulkUpdate().toString())
    fs.writeFileSync(path.join(libCrudDir, "prisma-reversals.ts"), writePrismaReversals(catalogDialect(schema.datasource?.provider) ?? "postgresql").toString())
    fs.writeFileSync(path.join(libExportDir, "prisma-rows.ts"), writePrismaExportRows().toString())
    fs.writeFileSync(path.join(libDir, "model-store.ts"), writeModelStore("prisma").toString())
  } else {
    // sql-parser.ts only ever sets datasource.provider to one of postgresql/mysql/sqlite
    // (it comes straight from the validated "prov" prompt), so this cast is safe.
    const dbProvider = schema.datasource!.provider as "postgresql" | "mysql" | "sqlite"
    generateDatabaseClient("pure-sql", dbProvider, baseDir)
    // Creating and updating a record, answered with the record as stored on this database.
    fs.writeFileSync(path.join(libCrudDir, "kysely-writes.ts"), writeKyselyWrites(dbProvider).toString())
    fs.writeFileSync(path.join(libCrudDir, "kysely-duplication.ts"), writeKyselyDuplication().toString())
    fs.writeFileSync(path.join(libCrudDir, "kysely-bulk-update.ts"), writeKyselyBulkUpdate().toString())
    fs.writeFileSync(path.join(libCrudDir, "kysely-reversals.ts"), writeKyselyReversals(dbProvider).toString())
    fs.writeFileSync(path.join(libExportDir, "kysely-rows.ts"), writeKyselyExportRows().toString())
    fs.writeFileSync(path.join(libDir, "model-store.ts"), writeModelStore("pure-sql", dbProvider).toString())
  }

  // The export download is a plain HTTP route in both API layers (a file isn't a tRPC response).
  // One route serves every model, so update-schema never adds or removes it per model.
  const exportRouteDir = path.join(baseDir, "app", "api", "export", "[model]")
  fs.mkdirSync(exportRouteDir, { recursive: true })
  fs.writeFileSync(
    path.join(exportRouteDir, "route.ts"),
    writeExportRoute(orm, schema.datasource?.provider ?? "postgresql").toString(),
  )

  generateImport(schema, orm, baseDir)
  generateAudit(schema, orm, api, baseDir)

  // Undo redemption: POST /api/undo (REST) or undo.redeem (tRPC).
  if (api === "rest") {
    const undoRouteDir = path.join(baseDir, "app", "api", "undo")
    fs.mkdirSync(undoRouteDir, { recursive: true })
    fs.writeFileSync(path.join(undoRouteDir, "route.ts"), writeUndoRoute().toString())
  } else {
    const routersDir = path.join(baseDir, "server", "trpc", "routers")
    fs.mkdirSync(routersDir, { recursive: true })
    fs.writeFileSync(path.join(routersDir, "undo.ts"), writeUndoRouter().toString())
  }

  if (api === "trpc") {
    generateTrpcCrud(schema, orm, baseDir)
    return
  }

  for (const currModel of schema.models) {
    const modelDir = path.join(baseDir, "app", "api", "crud", currModel.name);
    const idDir = path.join(modelDir, "[id]");
    const optionsDir = path.join(modelDir, "options");

    const { indexCode, idCode, optionsCode } =
      orm === "prisma"
        ? generatePrismaRoutes(schema, currModel, bulkRulesPending(currModel.name, protectedRoutes))
        : generateKyselyRoutes(schema, currModel, bulkRulesPending(currModel.name, protectedRoutes));

    fs.mkdirSync(modelDir, { recursive: true })
    fs.mkdirSync(idDir, { recursive: true })
    fs.mkdirSync(optionsDir, { recursive: true })

    fs.writeFileSync(path.join(modelDir, "route.ts"), indexCode.toString())
    fs.writeFileSync(path.join(idDir, "route.ts"), idCode.toString())
    fs.writeFileSync(path.join(optionsDir, "route.ts"), optionsCode.toString())
  }
}

// Data Import's server code. Under lib/import/: the per-model import metadata (derived from
// lib/parsed-schema.ts like lib/crud/filter-schema.ts), file parsing within the configured limits,
// column mapping, the bounded upload reader, value reading, row validation and confirmation, and,
// for the client the project uses, the store that reads and creates records and the ledger that
// commits each confirmed import exactly once. Its routes are plain HTTP in both API layers (a file upload isn't a tRPC call), one
// per action serving every model, so update-schema never adds or removes them per model.
function generateImport(schema: PrismaSchema.ParsedSchema, orm: string, baseDir: string) {
  const importDir = path.join(baseDir, "lib", "import")
  fs.mkdirSync(importDir, { recursive: true })
  fs.writeFileSync(path.join(importDir, "metadata.ts"), writeImportMetadata().toString())
  const client = orm === "prisma" ? "prisma" : "pure-sql"
  fs.writeFileSync(path.join(importDir, "import-schema.ts"), writeImportSchema(importLedgerCollision(schema.models, client)).toString())
  fs.writeFileSync(path.join(importDir, "parse.ts"), writeImportParse().toString())
  fs.writeFileSync(path.join(importDir, "mapping.ts"), writeImportMapping().toString())
  fs.writeFileSync(path.join(importDir, "upload.ts"), writeImportUpload().toString())
  fs.writeFileSync(path.join(importDir, "values.ts"), writeImportValues().toString())
  fs.writeFileSync(path.join(importDir, "validate.ts"), writeImportValidate().toString())
  fs.writeFileSync(path.join(importDir, "commit.ts"), writeImportCommit().toString())
  fs.writeFileSync(path.join(importDir, "client.ts"), writeImportClient().toString())
  const provider = schema.datasource?.provider ?? "unknown"
  fs.writeFileSync(path.join(importDir, "store.ts"), writeImportStore(client, provider).toString())
  fs.writeFileSync(
    path.join(importDir, "ledger.ts"),
    writeImportLedger(client, provider).toString(),
  )

  const routesDir = path.join(baseDir, "app", "api", "import", "[model]")
  fs.mkdirSync(path.join(routesDir, "preview"), { recursive: true })
  fs.writeFileSync(path.join(routesDir, "route.ts"), writeImportInfoRoute().toString())
  fs.writeFileSync(path.join(routesDir, "preview", "route.ts"), writeImportPreviewRoute().toString())
  fs.mkdirSync(path.join(routesDir, "commit"), { recursive: true })
  fs.writeFileSync(path.join(routesDir, "commit", "route.ts"), writeImportCommitRoute().toString())
}

// Audit Logs' server code, under lib/audit/: the event contract the panel reads and writes, the
// audit context its writes carry to the triggers (for the project's client and database), the
// actor of the current request, the viewer's read-only queries, and the SQL of the capture
// triggers the Audit Triggers page proposes. They are served by
// app/api/audit/** (REST) or server/trpc/routers/audit.ts (tRPC).
function generateAudit(schema: PrismaSchema.ParsedSchema, orm: "prisma" | "pure-sql", api: ApiLayer, baseDir: string) {
  const auditDir = path.join(baseDir, "lib", "audit")
  fs.mkdirSync(auditDir, { recursive: true })
  const dialect = (schema.datasource?.provider ?? "postgresql") as "postgresql" | "mysql" | "sqlite"
  fs.writeFileSync(path.join(auditDir, "contract.ts"), writeAuditContract().toString())
  fs.writeFileSync(path.join(auditDir, "context.ts"), writeAuditContext(orm, dialect).toString())
  fs.writeFileSync(path.join(auditDir, "actor.ts"), writeAuditActor().toString())
  fs.writeFileSync(path.join(auditDir, "queries.ts"), writeAuditQueries(dialect).toString())
  fs.writeFileSync(path.join(auditDir, "database.ts"), writeAuditDatabase(orm).toString())
  fs.writeFileSync(path.join(auditDir, "triggers.ts"), writeAuditTriggers().toString())
  // Record History: each model's audit identity, from this schema, and the record lookup.
  fs.writeFileSync(path.join(auditDir, "record-history.ts"), writeAuditRecordHistory().toString())
  // Record History's Revert: which edits it can revert, and the revert on the project's client.
  fs.writeFileSync(path.join(auditDir, "restore-plan.ts"), writeAuditRestorePlan().toString())
  fs.writeFileSync(path.join(auditDir, "restore.ts"), writeAuditRestore(orm, dialect).toString())

  if (api === "trpc") {
    const routersDir = path.join(baseDir, "server", "trpc", "routers")
    fs.mkdirSync(routersDir, { recursive: true })
    fs.writeFileSync(path.join(routersDir, "audit.ts"), writeAuditRouter().toString())
    return
  }
  const routeDir = path.join(baseDir, "app", "api", "audit")
  fs.mkdirSync(path.join(routeDir, "[id]"), { recursive: true })
  fs.writeFileSync(path.join(routeDir, "route.ts"), writeAuditListRoute().toString())
  fs.writeFileSync(path.join(routeDir, "[id]", "route.ts"), writeAuditEventRoute().toString())
  fs.mkdirSync(path.join(routeDir, "history"), { recursive: true })
  fs.writeFileSync(path.join(routeDir, "history", "route.ts"), writeRecordHistoryRoute().toString())
  fs.mkdirSync(path.join(routeDir, "history", "restore"), { recursive: true })
  fs.writeFileSync(path.join(routeDir, "history", "restore", "route.ts"), writeRestoreRoute().toString())
}

// One crud router (server/trpc/routers/crud/index.ts) dispatching on input.model to per-model
// handler files under ./models/ — the tRPC counterpart of app/api/crud/<Model>/**. Stale model
// files are cleared first so `acaraje update schema` drops handlers for removed models.
function generateTrpcCrud(schema: PrismaSchema.ParsedSchema, orm: string, baseDir: string) {
  const crudDir = path.join(baseDir, "server", "trpc", "routers", "crud")
  const modelsDir = path.join(crudDir, "models")
  fs.rmSync(modelsDir, { recursive: true, force: true })
  fs.mkdirSync(modelsDir, { recursive: true })

  fs.writeFileSync(path.join(crudDir, "types.ts"), writeCrudTypes().toString())
  fs.writeFileSync(
    path.join(crudDir, "index.ts"),
    writeCrudRouter(schema.models.map((m) => m.name)).toString(),
  )

  for (const currModel of schema.models) {
    const handlersCode =
      orm === "prisma"
        // Prisma's `mode: "insensitive"` is supported on PostgreSQL/MongoDB but not in sqlite
        ? writePrismaCrudHandlers(schema, currModel, schema.datasource?.provider !== "sqlite")
        : writeKyselyCrudHandlers(currModel, currModel.name, sqlDialect(schema))
    fs.writeFileSync(path.join(modelsDir, `${currModel.name}.ts`), handlersCode.toString())
  }
}

// The database a pure-SQL project targets, which the Kysely filter adapter needs for text
// matching and SQLite's value storage. sql-parser.ts only ever sets one of these three providers.
function sqlDialect(schema: PrismaSchema.ParsedSchema): S.SqlDialect {
  return schema.datasource!.provider as S.SqlDialect
}

// A REST model whose record route ([id], its single-record update) is protected while its
// collection route isn't: the regenerated Bulk Update handler stays off until the developer adds
// the record route's custom rules to it (BULK_RULES). On tRPC one protected file holds every
// handler of the model, so it never gets a Bulk Update its own code didn't opt into.
function bulkRulesPending(model: string, protectedRoutes: string[]): boolean {
  return protectedRoutes.includes(`${model}/[id]`) && !protectedRoutes.includes(model)
}

function generatePrismaRoutes(schema: PrismaSchema.ParsedSchema, currModel: PrismaSchema.PrismaModel, rulesPending: boolean) {
  // Prisma's `mode: "insensitive"` is supported on PostgreSQL/MongoDB but not in sqlite
  const caseInsensitive = schema.datasource?.provider !== "sqlite";

  const modelVar = currModel.name.charAt(0).toLowerCase() + currModel.name.slice(1);
  const prisma = `prisma.${modelVar}`;

  const idKind = recordIdKind(currModel);

  const indexCode = code`
    import { prisma } from "@/lib/prisma";

    ${P.writeCreateFoo(prisma, currModel.name)}

    ${P.writeReadFoo(currModel, prisma, caseInsensitive)}

    ${P.writeDeleteFoo(prisma, idKind)}

    ${P.writeBulkUpdateFoo(currModel.name, modelVar, caseInsensitive, currModel.mapName ?? currModel.name, schema.datasource?.provider ?? "unknown", rulesPending)}
  `

  const idCode = code`
    import { prisma } from "@/lib/prisma";

    ${P_id.writeReadFoo(prisma, idKind)}

    ${P_id.writeUpdateFoo(prisma, idKind, currModel.name)}

    ${P_id.writeDeleteFoo(prisma, idKind, currModel.name)}

    ${P_id.writeDuplicateFoo(currModel.name, modelVar)}
  `

  const optionsCode = code`
    import { prisma } from "@/lib/prisma";

    ${P_Opt.writeGetOptionList(currModel, prisma, caseInsensitive)}
  `

  return { indexCode, idCode, optionsCode }
}

function generateKyselyRoutes(schema: PrismaSchema.ParsedSchema, currModel: PrismaSchema.PrismaModel, rulesPending: boolean) {
  // Raw SQL's `ilike` is only understood by PostgreSQL — MySQL and SQLite fall back to `like`.
  const caseInsensitive = schema.datasource?.provider === "postgresql";

  const db = "db";
  const table = currModel.name;

  const indexCode = code`
    import { db } from "@/lib/db";

    ${S.writeCreateFoo(db, table)}

    ${S.writeReadFoo(currModel, db, table, sqlDialect(schema))}

    ${S.writeDeleteFoo(db, table)}

    ${S.writeBulkUpdateFoo(db, table, sqlDialect(schema), rulesPending)}
  `

  const idCode = code`
    import { db } from "@/lib/db";

    ${S_id.writeReadFoo(db, table)}

    ${S_id.writeUpdateFoo(db, table)}

    ${S_id.writeDeleteFoo(db, table)}

    ${S_id.writeDuplicateFoo(db, table, sqlDialect(schema))}
  `

  const optionsCode = code`
    import { db } from "@/lib/db";

    ${S_Opt.writeGetOptionList(currModel, db, table, caseInsensitive)}
  `

  return { indexCode, idCode, optionsCode }
}
