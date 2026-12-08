import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server")
const getStorageInfo = imp("getStorageInfo@@/lib/storage")
const storageErrorStatus = imp("storageErrorStatus@@/lib/storage")
const storageErrorMessage = imp("storageErrorMessage@@/lib/storage")

// The provider, access mode and upload limit of the panel's storage (lib/storage/info.ts).
const writeDriveStorageConfig = () => code`
export async function GET() {
  try {
    return ${NextResponse}.json(${getStorageInfo}());
  } catch (err) {
    console.error("Drive storage settings error:", err);
    const message = ${storageErrorMessage}(err, "Failed to read the storage settings");
    return ${NextResponse}.json({ error: message }, { status: ${storageErrorStatus}(err) });
  }
}
`

export default writeDriveStorageConfig
