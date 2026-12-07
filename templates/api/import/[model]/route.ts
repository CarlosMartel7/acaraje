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
 * limits, for Prisma panels the ledger model still to be added, and a key for the signed-in session.
 */
export const writeImportInfoRoute = () => code`
/**
 * What identifies one sign-in, under either login check the panel can be generated with: Better
 * Auth's session id, or the classic signed token's username and expiry (a token is issued once
 * per sign-in).
 */
type SignIn = { username: string; sessionId?: string; exp?: number };

/**
 * Identifies the signed-in session without revealing it (a hash of what names the sign-in). The
 * dialog scopes its "already imported" warnings to it, so they end when the user signs out.
 */
async function sessionKey(session: SignIn): Promise<string> {
  const signIn = session.sessionId !== undefined ? \`session\\n\${session.sessionId}\` : \`token\\n\${session.username}\\n\${session.exp}\`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signIn));
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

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
      sessionKey: await sessionKey(auth.session),
    });
  } catch (err) {
    // Logged here, never sent to the browser (see the preview and commit routes).
    console.error(\`Import settings for \${name} couldn't be read:\`, err);
    return ${NextResponse}.json({ error: "The import settings couldn't be read. Check the server logs." }, { status: 500 });
  }
}
`;

export default writeImportInfoRoute;
