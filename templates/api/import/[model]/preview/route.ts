import { code, imp } from "ts-poet";

const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const importSchema = imp("importSchema@@/lib/import/import-schema");
const findImportModel = imp("findImportModel@@/lib/import/metadata");
const readImportLimits = imp("readImportLimits@@/lib/import/parse");
const parseImportFile = imp("parseImportFile@@/lib/import/parse");
const readImportUpload = imp("readImportUpload@@/lib/import/upload");
const importErrorStatus = imp("importErrorStatus@@/lib/import/upload");
const suggestMappings = imp("suggestMappings@@/lib/import/mapping");
const checkMappings = imp("checkMappings@@/lib/import/mapping");
const ImportSuggestion = imp("t:ImportSuggestion@@/lib/import/mapping");
const validateImport = imp("validateImport@@/lib/import/validate");
const importReader = imp("importReader@@/lib/import/store");
const validationSummary = imp("validationSummary@@/lib/import/commit");
const importPreviewToken = imp("importPreviewToken@@/lib/import/commit");

/**
 * app/api/import/[model]/preview/route.ts: reads an uploaded file and shows what importing it
 * would do, writing nothing. Without mappings it suggests them; with the dialog's edited mappings
 * (form field "mappings", JSON) it checks and uses those. Every row is then validated with those
 * mappings (types, required values, relations, unique values), reading existing records only. A plain HTTP route in both API layers,
 * since a file upload isn't a tRPC call, and one route serves every model.
 */
export const writeImportPreviewRoute = () => code`
/** How many rows the preview shows. */
const SAMPLE_ROWS = 5;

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

  try {
    const limits = ${readImportLimits}();
    const upload = await ${readImportUpload}(req, limits);
    const file = ${parseImportFile}(upload.fileName, upload.bytes, limits);

    let mappings: ${ImportSuggestion}[];
    const sent = upload.field("mappings");
    if (sent === undefined) {
      mappings = ${suggestMappings}(file.columns, config);
    } else {
      let parsed: unknown;
      try {
        parsed = JSON.parse(sent);
      } catch {
        return ${NextResponse}.json({ error: "The mappings aren't valid JSON." }, { status: 400 });
      }
      const checked = ${checkMappings}(parsed, file.columns, config);
      if (!checked.ok) return ${NextResponse}.json({ error: checked.error }, { status: 400 });
      mappings = checked.mappings;
    }

    const validation = await ${validateImport}({ file, mappings, model: name, schema: ${importSchema}, reader: ${importReader} });

    return ${NextResponse}.json({
      model: name,
      fileName: upload.fileName,
      format: file.format,
      rowLabel: file.rowLabel,
      rowCount: file.rows.length,
      columns: file.columns,
      sampleRows: file.rows.slice(0, SAMPLE_ROWS),
      mappings,
      fields: config.fields,
      skipped: config.skipped,
      limits,
      // The rows' values stay on the server: confirming re-reads and re-validates the file, and
      // writes only if the result is still this preview.
      validation: ${validationSummary}(validation),
      previewToken: await ${importPreviewToken}({ model: name, fileName: upload.fileName, fileBytes: upload.bytes, mappings, validation }),
    });
  } catch (err) {
    const known = ${importErrorStatus}(err);
    if (known) return ${NextResponse}.json({ error: known.error, code: known.code }, { status: known.status });
    // Driver errors can carry connection strings, hosts or SQL: logged here, never sent to the browser.
    console.error(\`Import preview for \${name} failed:\`, err);
    return ${NextResponse}.json({ error: "The file couldn't be previewed. Try again, or check the server logs." }, { status: 500 });
  }
}
`;

export default writeImportPreviewRoute;
