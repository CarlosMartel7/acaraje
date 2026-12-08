import { code, imp } from "ts-poet";

const duplicateRecord = imp("duplicateRecord@@/lib/crud/duplicate-records");
const DuplicateOutcome = imp("t:DuplicateOutcome@@/lib/crud/duplicate-records");
const DuplicateStore = imp("t:DuplicateStore@@/lib/crud/duplicate-records");
const AuditContext = imp("t:AuditContext@@/lib/audit/context");
const openAuditContext = imp("openAuditContext@@/lib/audit/context");
const closeAuditContext = imp("closeAuditContext@@/lib/audit/context");

// Written to lib/crud/prisma-duplication.ts for orm "prisma": the duplication workflow
// (lib/crud/duplicate-records.ts) over Prisma, in one interactive transaction.
const writePrismaDuplication = () => code`
export interface PrismaDuplicationOptions {
  model: string;
  /** The model's Prisma client delegate, e.g. "product". */
  delegate: string;
  sourceId: string;
  request: unknown;
  /** Carried to the audit triggers: who duplicates, as a Duplicate. */
  audit: ${AuditContext};
}

function delegateOf(model: string): string {
  return model.charAt(0).toLowerCase() + model.slice(1);
}

/** Prisma's constraint errors: P2002 (unique) and P2003 (foreign key). */
export function describePrismaError(err: unknown): { kind: "unique" | "reference"; detail?: string } | null {
  const e = err as { code?: string; meta?: { target?: unknown; field_name?: unknown } } | null;
  if (e?.code === "P2002") {
    const target = e.meta?.target;
    return { kind: "unique", ...(Array.isArray(target) ? { detail: target.join(", ") } : typeof target === "string" ? { detail: target } : {}) };
  }
  if (e?.code === "P2003") return { kind: "reference", ...(typeof e.meta?.field_name === "string" ? { detail: e.meta.field_name } : {}) };
  return null;
}

/**
 * \`prisma\` is the project's PrismaClient. It is reached by delegate name, so it is typed loosely
 * here, like the generated handlers' \`as any\` casts.
 */
export function duplicatePrismaRecord(prisma: any, options: PrismaDuplicationOptions): Promise<${DuplicateOutcome}> {
  const storeFor = (tx: any): ${DuplicateStore} => ({
    readSource: (keyColumn, id) => tx[options.delegate].findUnique({ where: { [keyColumn]: id } }),
    referenceExists: async (model, column, value) =>
      (await tx[delegateOf(model)].findFirst({ where: { [column]: value }, select: { [column]: true } })) !== null,
    insert: (values) => tx[options.delegate].create({ data: values }),
  });

  return ${duplicateRecord}({
    model: options.model,
    sourceId: options.sourceId,
    request: options.request,
    // A batch of up to 100 inserts can outlast Prisma's 5-second default.
    transaction: (work) =>
      prisma.$transaction(
        async (tx: any) => {
          const audited = await ${openAuditContext}(tx, options.audit);
          const outcome = await work(storeFor(tx));
          await ${closeAuditContext}(tx, audited);
          return outcome;
        },
        { maxWait: 10_000, timeout: 60_000 },
      ),
    describeError: describePrismaError,
  });
}
`;

export default writePrismaDuplication;
