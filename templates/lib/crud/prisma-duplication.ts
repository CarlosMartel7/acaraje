import { code, imp } from "ts-poet";

const duplicateRecord = imp("duplicateRecord@@/lib/crud/duplicate-records");
const DuplicateOutcome = imp("t:DuplicateOutcome@@/lib/crud/duplicate-records");
const DuplicateStore = imp("t:DuplicateStore@@/lib/crud/duplicate-records");
const StoredDuplication = imp("t:StoredDuplication@@/lib/crud/duplicate-records");

// Written to lib/crud/prisma-duplication.ts for orm "prisma": the duplication workflow
// (lib/crud/duplicate-records.ts) over Prisma, in one interactive transaction.
const writePrismaDuplication = () => code`
export interface PrismaDuplicationOptions {
  model: string;
  /** The model's Prisma client delegate, e.g. "product". */
  delegate: string;
  sourceId: string;
  request: unknown;
  /** The AcarajeDuplications model and delegate, or null when the schema doesn't declare it. */
  ledger: { model: string; delegate: string } | null;
}

function delegateOf(model: string): string {
  return model.charAt(0).toLowerCase() + model.slice(1);
}

function toStored(row: any): ${StoredDuplication} | null {
  return row ? { model: String(row.model), sourceId: String(row.sourceId), outcome: String(row.outcome) } : null;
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
  const { ledger } = options;
  const storeFor = (tx: any): ${DuplicateStore} => ({
    findOutcome: async (confirmation) => toStored(await tx[ledger!.delegate].findUnique({ where: { confirmation } })),
    readSource: (keyColumn, id) => tx[options.delegate].findUnique({ where: { [keyColumn]: id } }),
    referenceExists: async (model, column, value) =>
      (await tx[delegateOf(model)].findFirst({ where: { [column]: value }, select: { [column]: true } })) !== null,
    insert: (values) => tx[options.delegate].create({ data: values }),
    saveOutcome: async (confirmation, record) => {
      await tx[ledger!.delegate].create({ data: { confirmation, ...record } });
    },
  });

  return ${duplicateRecord}({
    model: options.model,
    sourceId: options.sourceId,
    request: options.request,
    ledger,
    // A batch of up to 100 inserts can outlast Prisma's 5-second default.
    transaction: (work) => prisma.$transaction((tx: any) => work(storeFor(tx)), { maxWait: 10_000, timeout: 60_000 }),
    findOutcome: async (confirmation) => toStored(await prisma[ledger!.delegate].findUnique({ where: { confirmation } })),
    describeError: describePrismaError,
  });
}
`;

export default writePrismaDuplication;
