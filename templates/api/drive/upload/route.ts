import { code, imp } from "ts-poet";

const NextRequest = imp("NextRequest@next/server")
const NextResponse = imp("NextResponse@next/server")
const uploadDriveFile = imp("uploadDriveFile@@/lib/storage")
const readUploadForm = imp("readUploadForm@@/lib/storage")
const fieldUploadRestrictions = imp("fieldUploadRestrictions@@/lib/storage")
const storageErrorStatus = imp("storageErrorStatus@@/lib/storage")
const storageErrorMessage = imp("storageErrorMessage@@/lib/storage")

// Uploads go through lib/storage/upload.ts, which never overwrites a file by accident: a taken path
// answers 409 with the file that is there, and only an upload naming the version the admin
// reviewed (replaceVersion) replaces it.
const writeDriveUpload = () => code`
export async function POST(request: ${NextRequest}) {
  try {
    // Bounded by the upload limit while it is read, before the form is parsed.
    const formData = await ${readUploadForm}(request);
    const file = formData.get("file");
    const folderId = formData.get("folderId");
    const replaceVersion = formData.get("replaceVersion");

    if (!(file instanceof File)) return ${NextResponse}.json({ error: "No file provided" }, { status: 400 });
    if (typeof folderId !== "string" || !folderId.trim()) {
      return ${NextResponse}.json({ error: "No folderId provided" }, { status: 400 });
    }

    const result = await ${uploadDriveFile}({
      file,
      folderId,
      displayName: String(formData.get("displayName") ?? ""),
      replaceVersion: typeof replaceVersion === "string" && replaceVersion ? replaceVersion : undefined,
      // Set by the record forms' picker: the mapped field's type and size limits apply.
      restrictions: await ${fieldUploadRestrictions}(formData.get("field")),
    });
    if (result.status === "conflict") {
      return ${NextResponse}.json({ ...result, error: result.message }, { status: 409 });
    }
    return ${NextResponse}.json(result);
  } catch (err) {
    console.error("Drive upload file error:", err);
    const message = ${storageErrorMessage}(err, "Failed to upload file");
    return ${NextResponse}.json({ error: message }, { status: ${storageErrorStatus}(err) });
  }
}
`

export default writeDriveUpload
