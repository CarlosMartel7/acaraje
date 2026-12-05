import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const importSchema = imp("importSchema@@/lib/import/import-schema");
const findImportModel = imp("findImportModel@@/lib/import/metadata");
const readImportLimits = imp("readImportLimits@@/lib/import/parse");
const importLedgerSetup = imp("importLedgerSetup@@/lib/import/ledger");

/**
 * app/api/import/[model]/route.ts: what the table's Import action needs before a file is chosen —
 * whether the model takes imports (and why not), its writable and skipped columns, the upload
 * limits, and, for Prisma panels, the ledger model still to be added.
 */
export const writeImportInfoRoute = () => code`
export async function GET(_req: Request, { params }: { params: Promise<{ model: string }> }) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;

  const { model } = await params;
  const found = ${findImportModel}(${importSchema}, model);
  if (!found) return ${NextResponse}.json({ error: \`Unknown model "\${model}"\` }, { status: 404 });
  const { name, config } = found;
  try {
    return ${NextResponse}.json({
      model: name,
      importable: config.importable,
      reason: config.reason ?? null,
      fields: config.fields,
      skipped: config.skipped,
      limits: ${readImportLimits}(),
      ledgerSetup: config.importable ? ${importLedgerSetup}() : null,
    });
  } catch (err: any) {
    return ${NextResponse}.json({ error: err?.message || "Failed to read the import settings" }, { status: 500 });
  }
}
`;

export default writeImportInfoRoute;
