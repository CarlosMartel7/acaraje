import { code, imp } from "ts-poet";
import { writeBulkRulesDeclaration } from "../../../lib/crud/bulk-records";
import type { SqlDialect } from "../../../api/crud/[model]/sql";

const AuditEventTooLargeError = imp("AuditEventTooLargeError@@/lib/audit/context");
const TRPCError = imp("TRPCError@@trpc/server");
const internalError = imp("internalError@@/server/trpc/init");
const CrudHandlers = imp("t:CrudHandlers@@/server/trpc/routers/crud/types");
const db = imp("db@@/lib/db");
const resolveListQuery = imp("resolveListQuery@@/lib/crud/resolve-filters");
const filterSchema = imp("filterSchema@@/lib/crud/filter-schema");
const buildKyselyWhere = imp("buildKyselyWhere@@/lib/crud/kysely-filters");
const applyKyselyOrder = imp("applyKyselyOrder@@/lib/crud/kysely-filters");
const sanitizeInput = imp("sanitizeInput@@/lib/crud/resolve-filters");
const duplicateKyselyRecord = imp("duplicateKyselyRecord@@/lib/crud/kysely-duplication");
const insertRecord = imp("insertRecord@@/lib/crud/kysely-writes");
const updateRecord = imp("updateRecord@@/lib/crud/kysely-writes");
const DuplicationError = imp("DuplicationError@@/lib/crud/duplicate-records");
const withAuditContext = imp("withAuditContext@@/lib/audit/context");
const panelAuditContext = imp("panelAuditContext@@/lib/audit/actor");
const prepareMappedFields = imp("prepareMappedFields@@/lib/crud/field-writes");
const FieldValidationError = imp("FieldValidationError@@/lib/crud/field-writes");
const previewKyselyBulkUpdate = imp("previewKyselyBulkUpdate@@/lib/crud/kysely-bulk-update");
const commitKyselyBulkUpdate = imp("commitKyselyBulkUpdate@@/lib/crud/kysely-bulk-update");
const BulkUpdateError = imp("BulkUpdateError@@/lib/crud/bulk-records");
const readBulkUpdateLimit = imp("readBulkUpdateLimit@@/lib/crud/bulk-update");
const undoableKyselyWrite = imp("undoableKyselyWrite@@/lib/crud/kysely-reversals");

const LABEL_CANDIDATES = ["name", "title", "email", "code", "slug", "label", "storeName"];

// Written to server/trpc/routers/crud/models/<Model>.ts for orm "pure-sql".
// Mirrors templates/api/crud/[model]/{sql,id/sql,options/sql}.ts — keep them in sync. Filtering
// and sorting go through the same shared rules and Kysely adapter the REST sql routes use.
export function writeKyselyCrudHandlers(
  model: PrismaSchema.PrismaModel,
  table: string,
  dialect: SqlDialect,
) {
  // Raw SQL's `ilike` is only understood by PostgreSQL — MySQL and SQLite fall back to `like`.
  const likeOp = JSON.stringify(dialect === "postgresql" ? "ilike" : "like");
  const tableName = JSON.stringify(table);

  const labelField = model.fields.find((f) => LABEL_CANDIDATES.includes(f.name))?.name ?? null;
  const optionsWhere = labelField
    ? code`
      if (search) {
        query = query.where(${JSON.stringify(labelField)}, ${likeOp}, "%" + search + "%");
      }`
    : code`// No label field found on this model; search is a no-op`;
  const optionsColumns = labelField ? `["id", ${JSON.stringify(labelField)}]` : `["id"]`;
  const optionsLabel = labelField ? `r.${labelField}` : "r.id";

  return code`
const MODEL = ${JSON.stringify(model.name)};

// Relation-picker page size, matching the REST options route.
const OPTIONS_PAGE_SIZE = 20;

// A mapped field's value was refused: nothing was written. The issues travel to the form in the
// error's data (server/trpc/init.ts), so each is shown at its field.
function rethrowFieldError(err: unknown): void {
  if (!(err instanceof ${FieldValidationError})) return;
  throw new ${TRPCError}({ code: err.status === 503 ? "SERVICE_UNAVAILABLE" : "UNPROCESSABLE_CONTENT", message: err.message, cause: err });
}

${writeBulkRulesDeclaration(false)}
// Bulk Update (lib/crud/bulk-records.ts): this table's options, with the server's per-attempt limit.
function bulkOptions() {
  return {
    model: ${tableName},
    limit: ${readBulkUpdateLimit}(process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS),
    dialect: ${JSON.stringify(dialect)} as const,
    rules: BULK_RULES,
  };
}

// A bulk request that can't be handled keeps its message; anything else stays in the server log,
// since a driver's message can carry hosts, credentials or row values.
function rethrowBulkError(err: unknown): never {
  if (err instanceof ${BulkUpdateError}) throw new ${TRPCError}({ code: err.trpcCode, message: err.message });
  if (err instanceof ${AuditEventTooLargeError}) throw new ${TRPCError}({ code: "PAYLOAD_TOO_LARGE", message: err.message });
  console.error("Bulk update failed", err);
  throw new ${TRPCError}({ code: "INTERNAL_SERVER_ERROR", message: "Bulk update failed" });
}

export const handlers: ${CrudHandlers} = {
  async list({ page, pageSize, search, filters = [], sortField, sortOrder = "desc" }) {
    const query = ${resolveListQuery}({ filters, sortField, sortOrder }, ${filterSchema}, MODEL);
    if (!query.ok) throw new ${TRPCError}({ code: "BAD_REQUEST", message: query.error });

    const applyWhere = (eb: any) =>
      ${buildKyselyWhere}(eb, {
        table: ${tableName},
        filter: query.filter,
        search,
        searchFields: ${filterSchema}.models[MODEL].searchFields,
        dialect: ${JSON.stringify(dialect)},
      });

    try {
      const recordsQuery = ${applyKyselyOrder}(
        ${db}.selectFrom(${tableName} as any).selectAll().where(applyWhere),
        query.orderBy,
        ${filterSchema}.models[MODEL].fieldKinds,
        ${JSON.stringify(dialect)},
      ).limit(pageSize).offset((page - 1) * pageSize);

      const countQuery = ${db}
        .selectFrom(${tableName} as any)
        .select((eb) => eb.fn.countAll<number | string | bigint>().as("count"))
        .where(applyWhere);

      const [records, countResult] = await Promise.all([recordsQuery.execute(), countQuery.executeTakeFirst()]);
      const total = Number(countResult?.count ?? 0);

      return { records, total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
    } catch (err) {
      ${internalError}(err, "Failed to fetch records");
    }
  },

  async get(id) {
    let record;
    try {
      record = await ${db}.selectFrom(${tableName} as any).selectAll().where("id" as any, "=", id).executeTakeFirst();
    } catch (err) {
      ${internalError}(err, "Failed to fetch record");
    }
    if (!record) throw new ${TRPCError}({ code: "NOT_FOUND", message: "Record not found" });
    return record;
  },

  // lib/crud/kysely-writes.ts answers with the record as stored, on every database.
  async create(data, onUndo) {
    try {
      const values = { ...${sanitizeInput}(data), ...(await ${prepareMappedFields}(${tableName}, data, { action: "create" })) };
      const { result, undo } = await ${undoableKyselyWrite}(${db}, {
        model: ${tableName},
        operation: "INSERT",
        audit: await ${panelAuditContext}("Create"),
        undoable: onUndo !== undefined,
        write: (trx) => ${insertRecord}(trx, ${tableName}, values),
      });
      onUndo?.(undo);
      return result;
    } catch (err) {
      rethrowFieldError(err);
      ${internalError}(err, "Failed to create record");
    }
  },

  async update(id, data, onUndo) {
    try {
      const values = {
        ...${sanitizeInput}(data),
        ...(await ${prepareMappedFields}(${tableName}, data, {
          action: "update",
          readCurrent: () => ${db}.selectFrom(${tableName} as any).selectAll().where("id" as any, "=", id).executeTakeFirst(),
        })),
      };
      const { result, undo } = await ${undoableKyselyWrite}(${db}, {
        model: ${tableName},
        operation: "UPDATE",
        id,
        audit: await ${panelAuditContext}("Update"),
        undoable: onUndo !== undefined,
        write: (trx) => ${updateRecord}(trx, ${tableName}, id, values),
      });
      onUndo?.(undo);
      return result;
    } catch (err) {
      rethrowFieldError(err);
      ${internalError}(err, "Failed to update record");
    }
  },

  async delete(id, onUndo) {
    try {
      const { undo } = await ${undoableKyselyWrite}(${db}, {
        model: ${tableName},
        operation: "DELETE",
        id,
        audit: await ${panelAuditContext}("Delete"),
        undoable: onUndo !== undefined,
        write: (trx) => trx.deleteFrom(${tableName} as any).where("id" as any, "=", id).execute(),
      });
      onUndo?.(undo);
      return { success: true };
    } catch (err) {
      ${internalError}(err, "Failed to delete record");
    }
  },

  async deleteMany(ids) {
    try {
      const result = await ${withAuditContext}(${db}, await ${panelAuditContext}("Delete"), (trx) =>
        trx.deleteFrom(${tableName} as any).where("id" as any, "in", ids).executeTakeFirst(),
      );
      return { success: true, deleted: Number(result.numDeletedRows ?? 0) };
    } catch (err) {
      ${internalError}(err, "Failed to delete records");
    }
  },

  async deleteAll() {
    try {
      const result = await ${withAuditContext}(${db}, await ${panelAuditContext}("Delete"), (trx) =>
        trx.deleteFrom(${tableName} as any).executeTakeFirst(),
      );
      return { success: true, deleted: Number(result.numDeletedRows ?? 0) };
    } catch (err) {
      ${internalError}(err, "Failed to delete records");
    }
  },

  async duplicate(id, request) {
    try {
      return await ${duplicateKyselyRecord}(${db}, {
        model: ${tableName},
        sourceId: id,
        request,
        dialect: ${JSON.stringify(dialect)},
        audit: await ${panelAuditContext}("Duplicate"),
      });
    } catch (err) {
      if (err instanceof ${DuplicationError}) throw new ${TRPCError}({ code: err.trpcCode, message: err.message });
      if (err instanceof ${AuditEventTooLargeError}) throw new ${TRPCError}({ code: "PAYLOAD_TOO_LARGE", message: err.message });
      // Unexpected: the driver's message can carry hosts, credentials or row values, so it stays in the server log.
      console.error("Failed to duplicate record", err);
      throw new ${TRPCError}({ code: "INTERNAL_SERVER_ERROR", message: "Failed to duplicate record" });
    }
  },

  async bulkPreview(request) {
    try {
      return await ${previewKyselyBulkUpdate}(${db}, { ...bulkOptions(), request });
    } catch (err) {
      rethrowBulkError(err);
    }
  },

  async bulkUpdate(request) {
    try {
      return await ${commitKyselyBulkUpdate}(${db}, { ...bulkOptions(), request, audit: await ${panelAuditContext}("Update") });
    } catch (err) {
      rethrowBulkError(err);
    }
  },

  async options(page, search) {
    try {
      let query = ${db}.selectFrom(${tableName} as any).select(${optionsColumns} as any);
      ${optionsWhere}

      // Fetch one extra record to know whether another page follows, without a separate count query.
      const records = await query
        .offset((page - 1) * OPTIONS_PAGE_SIZE)
        .limit(OPTIONS_PAGE_SIZE + 1)
        .execute();

      return {
        options: records.slice(0, OPTIONS_PAGE_SIZE).map((r: any) => ({ value: r.id, label: ${optionsLabel} })),
        hasMore: records.length > OPTIONS_PAGE_SIZE,
      };
    } catch {
      return { options: [], hasMore: false };
    }
  },
};
`;
}

export default writeKyselyCrudHandlers;
