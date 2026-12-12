import { code } from "ts-poet";

// Written to lib/triggers/target.ts: the database a trigger change is meant for, described without
// credentials. The panel puts it in each proposal; the CLI computes it the same way from the
// project's .env and refuses a proposal reviewed for another database.
const writeTriggerTarget = () => code`
import path from "path";

const DEFAULT_PORTS: Record<string, string> = { postgresql: "5432", mysql: "3306" };

export type TargetResult = { ok: true; target: Triggers.ProposalTarget } | { ok: false; error: string };

/**
 * PostgreSQL and MySQL: host:port/database (plus PostgreSQL's ?schema=). SQLite: the database file,
 * relative to the project when it is inside it. User names, passwords and other parameters are
 * never included.
 */
export function describeTarget(databaseUrl: string | undefined, dialect: Triggers.Dialect, projectDir: string = process.cwd()): TargetResult {
  if (!databaseUrl) return { ok: false, error: "DATABASE_URL is not set, so the target database is unknown." };
  if (dialect === "sqlite") {
    const file = databaseUrl.startsWith("file:") ? databaseUrl.slice("file:".length) : databaseUrl;
    const absolute = path.resolve(projectDir, file.split("?")[0]);
    const relative = path.relative(projectDir, absolute);
    const inside = relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
    return { ok: true, target: { dialect, database: (inside ? relative : absolute).split(path.sep).join("/") } };
  }
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return { ok: false, error: "DATABASE_URL isn't a URL this panel can read." };
  }
  const port = url.port || DEFAULT_PORTS[dialect];
  const database = decodeURIComponent(url.pathname.replace(/^[/]+/, ""));
  const schema = dialect === "postgresql" ? url.searchParams.get("schema") : null;
  return { ok: true, target: { dialect, database: url.hostname + ":" + port + "/" + database + (schema ? "?schema=" + schema : "") } };
}
`;

export default writeTriggerTarget;
