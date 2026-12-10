import { code, imp } from "ts-poet";

const fetchRequestHandler = imp("fetchRequestHandler@@trpc/server/adapters/fetch")
const appRouter = imp("appRouter@@/server/trpc/root")
const createTRPCContext = imp("createTRPCContext@@/server/trpc/init")
const readBoundedUploadBody = imp("readBoundedUploadBody@@/lib/storage")
const storageErrorStatus = imp("storageErrorStatus@@/lib/storage")
const storageErrorMessage = imp("storageErrorMessage@@/lib/storage")
const FileTooLargeError = imp("FileTooLargeError@@/lib/storage")

// Written to app/api/trpc/[trpc]/route.ts — the single Next.js route every procedure goes through.
// tRPC parses a procedure's whole input before the procedure runs, so a Drive upload's body is
// bounded by the upload limit here, while it is read, as the REST upload route does.
export const writeTrpcRouteHandler = () => code`
const UPLOAD_PATH = "/api/trpc/drive.upload";

const handle = (req: Request) =>
  ${fetchRequestHandler}({
    endpoint: "/api/trpc",
    req,
    router: ${appRouter},
    createContext: ({ req, resHeaders }) => ${createTRPCContext}({ req, resHeaders }),
    onError: ({ path, error }) => {
      if (error.code === "INTERNAL_SERVER_ERROR") console.error(\`tRPC error on \${path}:\`, error);
    },
  });

/** A refused upload, shaped like the tRPC error a procedure would have answered with. */
function uploadRefused(err: unknown): Response {
  const tooLarge = err instanceof ${FileTooLargeError};
  const status = ${storageErrorStatus}(err);
  if (status === 500) console.error("tRPC error on drive.upload:", err);
  return Response.json(
    {
      error: {
        message: ${storageErrorMessage}(err, "Failed to upload file"),
        code: tooLarge ? -32013 : -32603,
        data: { code: tooLarge ? "PAYLOAD_TOO_LARGE" : "INTERNAL_SERVER_ERROR", httpStatus: status, path: "drive.upload" },
      },
    },
    { status },
  );
}

async function handler(req: Request): Promise<Response> {
  if (req.method === "POST" && new URL(req.url).pathname === UPLOAD_PATH) {
    let body: ArrayBuffer;
    try {
      body = await ${readBoundedUploadBody}(req);
    } catch (err) {
      return uploadRefused(err);
    }
    // A new request from its parts: Next.js's request isn't undici's own Request object, so
    // new Request(req, ...) can't copy it.
    return handle(new Request(req.url, { method: req.method, headers: req.headers, body, signal: req.signal }));
  }
  return handle(req);
}

export { handler as GET, handler as POST };
`;

export default writeTrpcRouteHandler;
