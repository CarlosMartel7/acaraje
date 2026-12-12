import { code, imp } from "ts-poet";

const NextRequest = imp("NextRequest@next/server")
const NextResponse = imp("NextResponse@next/server")
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth")
const serveDriveFile = imp("serveDriveFile@@/lib/storage")
const describeDriveFile = imp("describeDriveFile@@/lib/storage")
const storageErrorStatus = imp("storageErrorStatus@@/lib/storage")
const storageErrorMessage = imp("storageErrorMessage@@/lib/storage")

// Serves a stored file to the signed-in panel: GET /api/drive/file?key=<path>[&download=1]. HEAD
// answers from the file's metadata alone (404 when it is gone, 503 when storage can't be reached),
// for the record forms' previews.
// Generated for REST and tRPC panels alike, since tRPC can't stream a file. The session is checked
// here as well as by proxy.ts, so the route never serves a file on its own.
const writeDriveFile = () => code`
export async function GET(request: ${NextRequest}) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;

  try {
    const key = request.nextUrl.searchParams.get("key") ?? "";
    return await ${serveDriveFile}(key, { download: request.nextUrl.searchParams.get("download") === "1" });
  } catch (err) {
    console.error("Drive file error:", err);
    const message = ${storageErrorMessage}(err, "Failed to read the file");
    return ${NextResponse}.json({ error: message }, { status: ${storageErrorStatus}(err) });
  }
}

export async function HEAD(request: ${NextRequest}) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return new Response(null, { status: auth.error.status });

  try {
    return await ${describeDriveFile}(request.nextUrl.searchParams.get("key") ?? "");
  } catch (err) {
    console.error("Drive file info error:", err);
    return new Response(null, { status: ${storageErrorStatus}(err) });
  }
}
`

export default writeDriveFile
