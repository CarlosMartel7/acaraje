import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server")
const NextRequest = imp("NextRequest@next/server")
const deleteStorageSelection = imp("deleteStorageSelection@@/lib/storage")
const PartialDeletionError = imp("PartialDeletionError@@/lib/storage")
const storageErrorStatus = imp("storageErrorStatus@@/lib/storage")
const storageErrorMessage = imp("storageErrorMessage@@/lib/storage")

// lib/storage/delete.ts validates the whole selection and deletes each item; a partial failure
// answers with the paths that remain, so the client can refresh the listing and say so.
const writeDriveDelete = () => {

  return code`
const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export async function POST(request: ${NextRequest}) {
  try {
    const body = await request.json().catch(() => ({}));
    await ${deleteStorageSelection}({ files: asStrings(body.files), folders: asStrings(body.folders) });
    return ${NextResponse}.json({ success: true });
  } catch (err) {
    console.error("Drive delete error:", err);
    return ${NextResponse}.json(
      {
        error: ${storageErrorMessage}(err, "Failed to delete"),
        ...(err instanceof ${PartialDeletionError} ? { remaining: err.remaining } : {}),
      },
      { status: ${storageErrorStatus}(err) }
    );
  }
}
  `

}

export default writeDriveDelete
