import { code, imp } from "ts-poet";

const ImportFileError = imp("ImportFileError@@/lib/import/parse");
const fileTooLarge = imp("fileTooLarge@@/lib/import/parse");
const ImportLimits = imp("t:ImportLimits@@/lib/import/parse");

// Written to lib/import/upload.ts: reads an import request's multipart body without ever holding
// more than the configured file size (plus the form around it) in memory, and turns import errors
// into HTTP statuses. Framework-free (standard Request/Response), so the routes and tests share it.
const writeImportUpload = () => code`
/** Room for the multipart framing and the other form fields (mappings, request id) around the file. */
const FORM_OVERHEAD_BYTES = 256 * 1024;

/** A problem with the request itself rather than with the file's contents. */
export class ImportRequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ImportRequestError";
  }
}

export interface ImportUpload {
  fileName: string;
  bytes: Uint8Array;
  /** A text field of the form (e.g. "mappings"), if it was sent. */
  field(name: string): string | undefined;
}

/**
 * Reads the uploaded file (form field "file") and the other form fields. An upload over the size
 * limit is refused as soon as it is known to be: from Content-Length when the client sends it,
 * otherwise once that many bytes have arrived.
 */
export async function readImportUpload(req: Request, limits: ${ImportLimits}): Promise<ImportUpload> {
  const type = req.headers.get("content-type") ?? "";
  if (!/^multipart\\/form-data/i.test(type)) {
    throw new ImportRequestError(415, "Upload the file as multipart/form-data.");
  }
  const cap = limits.maxBytes + FORM_OVERHEAD_BYTES;
  const declared = Number(req.headers.get("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > cap) throw ${fileTooLarge}(limits);

  const body = await readAtMost(req, cap, limits);
  let form: FormData;
  try {
    form = await new Response(body, { headers: { "content-type": type } }).formData();
  } catch {
    throw new ImportRequestError(400, "The upload couldn't be read. Choose the file and try again.");
  }

  const file = form.get("file");
  if (!file || typeof file === "string") throw new ImportRequestError(400, "Choose a .csv or .json file to import.");
  if (file.size > limits.maxBytes) throw ${fileTooLarge}(limits);

  return {
    fileName: (file as File).name || "upload",
    bytes: new Uint8Array(await file.arrayBuffer()),
    field: (name) => {
      const value = form.get(name);
      return typeof value === "string" ? value : undefined;
    },
  };
}

/** The request body, refused once it outgrows \`cap\`. An ArrayBuffer, which every BodyInit accepts. */
async function readAtMost(req: Request, cap: number, limits: ${ImportLimits}): Promise<ArrayBuffer> {
  if (!req.body) return new ArrayBuffer(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      throw ${fileTooLarge}(limits);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}

/** The HTTP status and message for an import error, or null for an unexpected one. */
export function importErrorStatus(err: unknown): { status: number; error: string; code?: string } | null {
  if (err instanceof ImportRequestError) return { status: err.status, error: err.message };
  if (err instanceof ${ImportFileError}) {
    const status =
      err.code === "FILE_TOO_LARGE" || err.code === "TOO_MANY_ROWS" ? 413 : err.code === "UNSUPPORTED_FORMAT" ? 415 : 400;
    return { status, error: err.message, code: err.code };
  }
  return null;
}
`;

export default writeImportUpload;
