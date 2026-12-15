import { code, imp } from "ts-poet";
import { writeBulkRulesDeclaration } from "../../../lib/crud/bulk-records";
import { recordIdKind } from "../../../lib/crud/record-ids";

const AuditEventTooLargeError = imp("AuditEventTooLargeError@@/lib/audit/context");
const TRPCError = imp("TRPCError@@trpc/server");
const internalError = imp("internalError@@/server/trpc/init");
const CrudHandlers = imp("t:CrudHandlers@@/server/trpc/routers/crud/types");
const prismaClient = imp("prisma@@/lib/prisma");
const filterSchema = imp("filterSchema@@/lib/crud/filter-schema");
const resolveListQuery = imp("resolveListQuery@@/lib/crud/resolve-filters");
const buildPrismaListArgs = imp("buildPrismaListArgs@@/lib/crud/prisma-filters");
const sanitizeInput = imp("sanitizeInput@@/lib/crud/resolve-filters");
const duplicatePrismaRecord = imp("duplicatePrismaRecord@@/lib/crud/prisma-duplication");
const DuplicationError = imp("DuplicationError@@/lib/crud/duplicate-records");
const withAuditContext = imp("withAuditContext@@/lib/audit/context");
const panelAuditContext = imp("panelAuditContext@@/lib/audit/actor");
const parseRecordId = imp("parseRecordId@@/lib/crud/record-ids");
const parseRecordIds = imp("parseRecordIds@@/lib/crud/record-ids");
const prepareMappedFields = imp("prepareMappedFields@@/lib/crud/field-writes");
const FieldValidationError = imp("FieldValidationError@@/lib/crud/field-writes");
const previewPrismaBulkUpdate = imp("previewPrismaBulkUpdate@@/lib/crud/prisma-bulk-update");
const commitPrismaBulkUpdate = imp("commitPrismaBulkUpdate@@/lib/crud/prisma-bulk-update");
const BulkUpdateError = imp("BulkUpdateError@@/lib/crud/bulk-records");
const readBulkUpdateLimit = imp("readBulkUpdateLimit@@/lib/crud/bulk-update");
const undoablePrismaWrite = imp("undoablePrismaWrite@@/lib/crud/prisma-reversals");

const LABEL_CANDIDATES = ["name", "title", "email", "code", "slug", "label", "storeName"];

// Written to server/trpc/routers/crud/models/<Model>.ts for orm "prisma".
// Mirrors templates/api/crud/[model]/{prisma,id/prisma,options/prisma}.ts — keep them in sync.
// Filtering and sorting go through the shared rules (lib/crud/resolve-filters.ts) and the Prisma
// adapter (lib/crud/prisma-filters.ts), with the model metadata from lib/crud/filter-schema.ts.
export function writePrismaCrudHandlers(
  schema: PrismaSchema.ParsedSchema,
  model: PrismaSchema.PrismaModel,
  caseInsensitive: boolean,
) {
  const modelVar = model.name.charAt(0).toLowerCase() + model.name.slice(1);
  const delegate = code`${prismaClient}.${modelVar}`;
  const idKind = recordIdKind(model);

  const mode = caseInsensitive ? `, mode: "insensitive"` : "";

  const labelField = model.fields.find((f) => LABEL_CANDIDATES.includes(f.name))?.name ?? null;
  const optionsWhere = labelField ? `{ ${labelField}: { contains: search${mode} } }` : "undefined";
  const optionsSelect = labelField ? `{ id: true, ${labelField}: true }` : `{ id: true }`;
  const optionsLabel = labelField ? `r.${labelField}` : "r.id";

  return code`
const MODEL = ${JSON.stringify(model.name)};

// Relation-picker page size, matching the REST options route.
const OPTIONS_PAGE_SIZE = 20;

// Ids arrive as text, but Prisma expects the id column's own type (a number for Int, a bigint for
// BigInt). One that can't be converted is the caller's mistake, answered like the REST routes' 400.
const ID_KIND = ${JSON.stringify(idKind)} as const;

function recordId(raw: string) {
  const id = ${parseRecordId}(raw, ID_KIND);
  if (id === null) throw new ${TRPCError}({ code: "BAD_REQUEST", message: "Invalid id" });
  return id;
}

function recordIds(raw: string[]) {
  const ids = ${parseRecordIds}(raw, ID_KIND);
  if (ids === null) throw new ${TRPCError}({ code: "BAD_REQUEST", message: "Invalid id" });
  return ids;
}

// A mapped field's value was refused: nothing was written. The issues travel to the form in the
// error's data (server/trpc/init.ts), so each is shown at its field.
function rethrowFieldError(err: unknown): void {
  if (!(err instanceof ${FieldValidationError})) return;
  throw new ${TRPCError}({ code: err.status === 503 ? "SERVICE_UNAVAILABLE" : "UNPROCESSABLE_CONTENT", message: err.message, cause: err });
}

${writeBulkRulesDeclaration(false)}
// Bulk Update (lib/crud/bulk-records.ts): this model's options, with the server's per-attempt limit.
function bulkOptions() {
  return {
    model: MODEL,
    delegate: ${JSON.stringify(modelVar)},
    limit: ${readBulkUpdateLimit}(process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS),
    caseInsensitive: ${caseInsensitive},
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

    const { where, orderBy } = ${buildPrismaListArgs}({
      filter: query.filter,
      orderBy: query.orderBy,
      search,
      searchFields: ${filterSchema}.models[MODEL].searchFields,
      caseInsensitive: ${caseInsensitive},
    });

    try {
      const [records, total] = await Promise.all([
        ${delegate}.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          ...(orderBy ? { orderBy } : {}),
        }),
        ${delegate}.count({ where }),
      ]);

      return { records, total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
    } catch (err) {
      ${internalError}(err, "Failed to fetch records");
    }
  },

  async get(rawId) {
    const id = recordId(rawId);
    let record;
    try {
      record = await ${delegate}.findUnique({ where: { id } as any });
    } catch (err) {
      ${internalError}(err, "Failed to fetch record");
    }
    if (!record) throw new ${TRPCError}({ code: "NOT_FOUND", message: "Record not found" });
    return record;
  },

  async create(data, onUndo) {
    try {
      const values = { ...${sanitizeInput}(data), ...(await ${prepareMappedFields}(MODEL, data, { action: "create" })) };
      const { result, undo } = await ${undoablePrismaWrite}<Crud.RecordRow>(${prismaClient}, {
        model: MODEL,
        operation: "INSERT",
        audit: await ${panelAuditContext}("Create"),
        undoable: onUndo !== undefined,
        write: (tx) => tx.${modelVar}.create({ data: values as any }),
      });
      onUndo?.(undo);
      return result;
    } catch (err) {
      rethrowFieldError(err);
      ${internalError}(err, "Failed to create record");
    }
  },

  async update(rawId, data, onUndo) {
    const id = recordId(rawId);
    try {
      const values = {
        ...${sanitizeInput}(data),
        ...(await ${prepareMappedFields}(MODEL, data, { action: "update", readCurrent: () => ${delegate}.findUnique({ where: { id } as any }) })),
      };
      const { result, undo } = await ${undoablePrismaWrite}<Crud.RecordRow>(${prismaClient}, {
        model: MODEL,
        operation: "UPDATE",
        id,
        audit: await ${panelAuditContext}("Update"),
        undoable: onUndo !== undefined,
        write: (tx) => tx.${modelVar}.update({ where: { id } as any, data: values as any }),
      });
      onUndo?.(undo);
      return result;
    } catch (err) {
      rethrowFieldError(err);
      ${internalError}(err, "Failed to update record");
    }
  },

  async delete(rawId, onUndo) {
    const id = recordId(rawId);
    try {
      const { undo } = await ${undoablePrismaWrite}(${prismaClient}, {
        model: MODEL,
        operation: "DELETE",
        id,
        audit: await ${panelAuditContext}("Delete"),
        undoable: onUndo !== undefined,
        write: (tx) => tx.${modelVar}.delete({ where: { id } as any }),
      });
      onUndo?.(undo);
      return { success: true };
    } catch (err) {
      ${internalError}(err, "Failed to delete record");
    }
  },

  async deleteMany(rawIds) {
    const ids = recordIds(rawIds);
    try {
      const result = await ${withAuditContext}(${prismaClient}, await ${panelAuditContext}("Delete"), (tx) =>
        tx.${modelVar}.deleteMany({ where: { id: { in: ids } } as any }),
      );
      return { success: true, deleted: result.count };
    } catch (err) {
      ${internalError}(err, "Failed to delete records");
    }
  },

  async deleteAll() {
    try {
      const result = await ${withAuditContext}(${prismaClient}, await ${panelAuditContext}("Delete"), (tx) => tx.${modelVar}.deleteMany({}));
      return { success: true, deleted: result.count };
    } catch (err) {
      ${internalError}(err, "Failed to delete records");
    }
  },

  async duplicate(id, request) {
    try {
      return await ${duplicatePrismaRecord}(${prismaClient}, {
        model: MODEL,
        delegate: ${JSON.stringify(modelVar)},
        sourceId: id,
        request,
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
      return await ${previewPrismaBulkUpdate}(${prismaClient}, { ...bulkOptions(), request });
    } catch (err) {
      rethrowBulkError(err);
    }
  },

  async bulkUpdate(request) {
    try {
      return await ${commitPrismaBulkUpdate}(${prismaClient}, {
        ...bulkOptions(),
        request,
        table: ${JSON.stringify(model.mapName ?? model.name)},
        provider: ${JSON.stringify(schema.datasource?.provider ?? "unknown")},
        audit: await ${panelAuditContext}("Update"),
      });
    } catch (err) {
      rethrowBulkError(err);
    }
  },

  async options(page, search) {
    try {
      // Fetch one extra record to know whether another page follows, without a separate count query.
      const records = await ${delegate}.findMany({
        where: ${optionsWhere},
        skip: (page - 1) * OPTIONS_PAGE_SIZE,
        take: OPTIONS_PAGE_SIZE + 1,
        select: ${optionsSelect},
      });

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

export default writePrismaCrudHandlers;
