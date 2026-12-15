import { code, imp } from "ts-poet";

const AuditEventTooLargeError = imp("AuditEventTooLargeError@@/lib/audit/context");
const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const importSchema = imp("importSchema@@/lib/import/import-schema");
const findImportModel = imp("findImportModel@@/lib/import/metadata");
const readImportLimits = imp("readImportLimits@@/lib/import/parse");
const parseImportFile = imp("parseImportFile@@/lib/import/parse");
const readImportUpload = imp("readImportUpload@@/lib/import/upload");
const importErrorStatus = imp("importErrorStatus@@/lib/import/upload");
const checkMappings = imp("checkMappings@@/lib/import/mapping");
const importReader = imp("importReader@@/lib/import/store");
const createImportRecords = imp("createImportRecords@@/lib/import/store");
const ImportWriteError = imp("ImportWriteError@@/lib/import/store");
const isImportRequestId = imp("isImportRequestId@@/lib/import/ledger");
const importLedgerSetup = imp("importLedgerSetup@@/lib/import/ledger");
const findImportBatch = imp("findImportBatch@@/lib/import/ledger");
const runImportBatch = imp("runImportBatch@@/lib/import/ledger");
const panelAuditContext = imp("panelAuditContext@@/lib/audit/actor");
const ImportRequestConflictError = imp("ImportRequestConflictError@@/lib/import/ledger");
const commitImport = imp("commitImport@@/lib/import/commit");
const parsePreviewToken = imp("parsePreviewToken@@/lib/import/commit");
const validationSummary = imp("validationSummary@@/lib/import/commit");
const ImportOutcome = imp("t:ImportOutcome@@/lib/import/commit");

/**
 * app/api/import/[model]/commit/route.ts: confirms an import. The client sends the same file and
 * mappings it previewed, the previewToken of the preview it confirmed ("preview"), and an
 * Idempotency-Key header it reuses on every retry of this confirmation. A request id that already
 * committed returns its original outcome before the file is even read; otherwise the file is
 * re-read, revalidated, and written in one transaction only if file, mappings, accepted rows and
 * their values are still exactly the reviewed preview.
 */
export const writeImportCommitRoute = () => code`
const LEDGER_SETUP_MESSAGE =
  "Data Import needs one-time setup: add this model to your Prisma schema, then run your migration (npm run db:push) and npm run db:generate.";

export async function POST(req: ${NextRequest}, { params }: { params: Promise<{ model: string }> }) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;

  const { model } = await params;
  const found = ${findImportModel}(${importSchema}, model);
  if (!found) return ${NextResponse}.json({ error: \`Unknown model "\${model}"\` }, { status: 404 });
  const { name, config } = found;
  if (!config.importable) {
    return ${NextResponse}.json({ error: \`Records can't be imported into \${name}: \${config.reason}.\` }, { status: 409 });
  }

  const requestId = req.headers.get("idempotency-key");
  if (!${isImportRequestId}(requestId)) {
    return ${NextResponse}.json({ error: "Send the confirmation's request id in the Idempotency-Key header." }, { status: 400 });
  }
  const setup = ${importLedgerSetup}();
  if (setup) return ${NextResponse}.json({ error: LEDGER_SETUP_MESSAGE, code: "LEDGER_SETUP", setup }, { status: 409 });

  let rowLabel = "Row";
  try {
    const earlier = await ${findImportBatch}<${ImportOutcome}>(requestId);
    if (earlier) {
      if (earlier.model !== name) throw new ${ImportRequestConflictError}(requestId, earlier.model);
      return ${NextResponse}.json({ status: "replayed", outcome: earlier.outcome });
    }

    const limits = ${readImportLimits}();
    const upload = await ${readImportUpload}(req, limits);
    const file = ${parseImportFile}(upload.fileName, upload.bytes, limits);
    rowLabel = file.rowLabel;

    let sentMappings: unknown;
    try {
      sentMappings = JSON.parse(upload.field("mappings") ?? "");
    } catch {
      return ${NextResponse}.json({ error: "Send the mappings you previewed (form field \\"mappings\\", JSON)." }, { status: 400 });
    }
    const checked = ${checkMappings}(sentMappings, file.columns, config);
    if (!checked.ok) return ${NextResponse}.json({ error: checked.error }, { status: 400 });
    const previewToken = ${parsePreviewToken}(upload.field("preview"));
    if (!previewToken) {
      return ${NextResponse}.json({ error: "Send the preview you confirmed (form field \\"preview\\", its previewToken)." }, { status: 400 });
    }

    // The imported records reach the audit triggers as one Import by the signed-in account.
    const audit = await ${panelAuditContext}("Import");
    const result = await ${commitImport}({
      requestId,
      model: name,
      fileName: upload.fileName,
      fileBytes: upload.bytes,
      file,
      mappings: checked.mappings,
      previewToken,
      schema: ${importSchema},
      deps: {
        reader: ${importReader},
        findImportBatch: ${findImportBatch},
        runImportBatch: (id, model, work) => ${runImportBatch}(id, model, work, audit),
        createImportRecords: ${createImportRecords},
      },
    });

    switch (result.status) {
      case "committed":
        return ${NextResponse}.json({ status: "committed", outcome: result.outcome }, { status: 201 });
      case "replayed":
        return ${NextResponse}.json({ status: "replayed", outcome: result.outcome });
      case "nothing-to-import":
        return ${NextResponse}.json(
          {
            error: "No rows can be imported, so nothing was written. Fix the rejected rows or the mappings and preview again.",
            code: "NOTHING_TO_IMPORT",
            validation: ${validationSummary}(result.validation),
          },
          { status: 422 },
        );
      case "changed":
        return ${NextResponse}.json(
          {
            error: \`This isn't the preview you reviewed: the file, the mappings or the data changed since then (\${result.validation.valid.length} can be imported now). Nothing was written; review the preview again before confirming.\`,
            code: "PREVIEW_CHANGED",
            validation: ${validationSummary}(result.validation),
          },
          { status: 409 },
        );
    }
  } catch (err) {
    if (err instanceof ${ImportWriteError}) {
      console.error(\`Import into \${name}: \${rowLabel.toLowerCase()} \${err.row} couldn't be saved:\`, err.cause);
      return ${NextResponse}.json(
        {
          error: \`\${rowLabel} \${err.row} couldn't be saved: \${err.reason}. The import was rolled back, so no records were created.\`,
          code: "WRITE_FAILED",
          row: err.row,
        },
        { status: 409 },
      );
    }
    if (err instanceof ${ImportRequestConflictError}) {
      return ${NextResponse}.json({ error: err.message, code: "REQUEST_CONFLICT" }, { status: 409 });
    }
    if (err instanceof ${AuditEventTooLargeError}) {
      return ${NextResponse}.json({ error: err.message, code: "AUDIT_EVENT_TOO_LARGE" }, { status: 413 });
    }
    const known = ${importErrorStatus}(err);
    if (known) return ${NextResponse}.json({ error: known.error, code: known.code }, { status: known.status });
    // The outcome is unknown (the connection may have dropped around the commit). Retrying with the
    // same request id is safe: it returns the committed result instead of importing twice. Driver
    // errors can carry connection strings, hosts or SQL: logged here, never sent to the browser.
    console.error(\`Import into \${name} failed:\`, err);
    return ${NextResponse}.json(
      {
        error:
          "The import didn't complete. Try again: if it was saved, retrying shows its result instead of importing twice. The server log has the details.",
      },
      { status: 500 },
    );
  }
}
`;

export default writeImportCommitRoute;
