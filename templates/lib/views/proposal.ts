import { code, imp } from "ts-poet";

const tokenize = imp("tokenize@@/lib/triggers/sql");
const splitStatements = imp("splitStatements@@/lib/triggers/sql");
const qualify = imp("qualify@@/lib/triggers/sql");
const SqlToken = imp("t:SqlToken@@/lib/triggers/sql");
const canonicalJson = imp("canonicalJson@@/lib/triggers/proposal");

/**
 * lib/views/proposal.ts: turns a developer's create, edit or drop of a view definition into a
 * reviewed proposal against the last verified catalog read (lib/parsed-views.ts). Pure: it reads
 * no file and runs no SQL, so the draft SQL is never executed. The proposal records the installed
 * definition and columns it was reviewed against, so the CLI can refuse it if the database changed
 * since. It reuses the trigger manager's SQL tokenizer, identifier quoting and canonical JSON.
 *
 * Output columns: a draft is never run, so its columns are read from the SQL itself, when it names
 * them (an explicit column list, or a first SELECT whose items are columns or aliased). Types and
 * anything else are only known once the view is created; the review says so. A change that could
 * break a view reading this one (one that drops, renames or can't name its columns) is refused:
 * nothing cascades.
 */
export const writeViewProposal = () => code`
export type ViewProposalContext = {
  /** The last verified catalog read of the views. */
  views: SchemaMetadata.View[];
  /** Tables the last verified catalog read listed, which a new view can't be named after. */
  tables: { schema: string | null; name: string }[];
  dialect: SchemaMetadata.Dialect;
  verifiedAt: string;
  target: Views.ProposalTarget;
  project: string;
};

export type ViewProposalResult = { ok: true; proposal: Views.Proposal } | { ok: false; errors: string[] };

const isWord = (token: ${SqlToken} | undefined, ...words: string[]) => token?.kind === "word" && words.indexOf(token.value) !== -1;
const isSymbol = (token: ${SqlToken} | undefined, value: string) => token?.kind === "symbol" && token.value === value;
const isName = (token: ${SqlToken} | undefined) => token !== undefined && (token.kind === "word" || token.kind === "quoted");

/** PostgreSQL folds unquoted identifiers to lower case; MySQL and SQLite keep them as written. */
function identifier(sql: string, token: ${SqlToken}, dialect: SchemaMetadata.Dialect): string {
  if (token.kind === "quoted") return token.value;
  const text = sql.slice(token.start, token.end);
  return dialect === "postgresql" ? text.toLowerCase() : text;
}

/** Whether two identifiers name the same object: SQLite and MySQL (on most systems) ignore case. */
export function sameIdentifier(a: string, b: string, dialect: SchemaMetadata.Dialect): boolean {
  return dialect === "postgresql" ? a === b : a.toLowerCase() === b.toLowerCase();
}

/** Whether an installed view or table is the one \\\`name\\\` declares (an unqualified name matches any schema). */
export function namesObject(object: { schema: string | null; name: string }, name: Views.ProposalViewName, dialect: SchemaMetadata.Dialect): boolean {
  if (!sameIdentifier(object.name, name.name, dialect)) return false;
  return name.schema === null || object.schema === null || sameIdentifier(object.schema, name.schema, dialect);
}

export type CreateView = {
  name: Views.ProposalViewName;
  /** The explicit output column list (CREATE VIEW v (a, b) AS ...), or null. */
  columnList: string[] | null;
  /** Everything after AS: the query, as written. */
  query: string;
};

/**
 * A single CREATE VIEW statement this manager can propose: CREATE [OR REPLACE] VIEW name
 * [(columns)] AS query. Materialized, temporary and recursive views, IF NOT EXISTS (which would
 * silently do nothing) and MySQL's ALGORITHM, DEFINER and SQL SECURITY options are refused.
 */
export function parseCreateView(sql: string, dialect: SchemaMetadata.Dialect): { ok: true; view: CreateView } | { ok: false; error: string } {
  const unsupported = { ok: false as const, error: "Write one statement of the form CREATE VIEW name [(columns)] AS SELECT ..." };
  const tokens = ${tokenize}(sql, dialect);
  if (!isWord(tokens[0], "CREATE")) return unsupported;
  let i = 1;
  if (isWord(tokens[i], "OR") && isWord(tokens[i + 1], "REPLACE")) i += 2;
  if (isWord(tokens[i], "MATERIALIZED")) return { ok: false, error: "Materialized views aren't managed here: only ordinary views are." };
  if (isWord(tokens[i], "TEMP", "TEMPORARY")) return { ok: false, error: "Temporary views only last for one connection, so they can't be a migration." };
  if (isWord(tokens[i], "RECURSIVE")) return { ok: false, error: "Recursive views aren't supported here; use WITH RECURSIVE inside an ordinary view." };
  if (isWord(tokens[i], "ALGORITHM", "DEFINER", "SQL")) return { ok: false, error: "MySQL view options (ALGORITHM, DEFINER, SQL SECURITY) aren't supported here; write CREATE VIEW name AS SELECT ..." };
  if (!isWord(tokens[i], "VIEW")) return unsupported;
  i += 1;
  if (isWord(tokens[i], "IF")) return { ok: false, error: "IF NOT EXISTS would silently keep an existing view; write CREATE VIEW name AS ..." };
  if (!isName(tokens[i])) return unsupported;
  let name: Views.ProposalViewName = { schema: null, name: identifier(sql, tokens[i], dialect) };
  i += 1;
  if (isSymbol(tokens[i], ".") && isName(tokens[i + 1])) {
    name = { schema: name.name, name: identifier(sql, tokens[i + 1], dialect) };
    i += 2;
  }
  let columnList: string[] | null = null;
  if (isSymbol(tokens[i], "(")) {
    columnList = [];
    i += 1;
    while (i < tokens.length && !isSymbol(tokens[i], ")")) {
      if (isName(tokens[i])) columnList.push(identifier(sql, tokens[i], dialect));
      else if (!isSymbol(tokens[i], ",")) return unsupported;
      i += 1;
    }
    if (!isSymbol(tokens[i], ")") || columnList.length === 0) return unsupported;
    i += 1;
  }
  if (!isWord(tokens[i], "AS") || i + 1 >= tokens.length) return unsupported;
  const query = sql.slice(tokens[i + 1].start).trim();
  return { ok: true, view: { name, columnList, query } };
}

/** The statement that creates a view, from its parsed parts: always plain CREATE VIEW unless replacing. */
export function createViewStatement(view: CreateView, dialect: SchemaMetadata.Dialect, replace: boolean): string {
  const columns = view.columnList ? " (" + view.columnList.map((column) => ${qualify}({ schema: null, name: column }, dialect)).join(", ") + ")" : "";
  return (replace ? "CREATE OR REPLACE VIEW " : "CREATE VIEW ") + ${qualify}(view.name, dialect) + columns + " AS\\n" + view.query;
}

export function dropViewStatement(view: { schema: string | null; name: string }, dialect: SchemaMetadata.Dialect): string {
  return "DROP VIEW " + ${qualify}(view, dialect);
}

/** How the editor starts for an installed view: its stored definition as a CREATE VIEW statement. */
export function installedViewSql(view: SchemaMetadata.View, dialect: SchemaMetadata.Dialect): string | null {
  if (view.definition === null) return null;
  // SQLite keeps the whole CREATE VIEW statement; PostgreSQL and MySQL keep the query.
  if (dialect === "sqlite") return view.definition.trim();
  return "CREATE VIEW " + ${qualify}({ schema: view.schema, name: view.name }, dialect) + " AS\\n" + view.definition.trim();
}

/**
 * The output column names a query's first SELECT declares, when every item names one: a column
 * (possibly qualified) or an aliased expression. null with the reason when the SQL alone can't say
 * (SELECT *, an unaliased expression, VALUES...): the database decides those names.
 */
export function declaredColumns(query: string, dialect: SchemaMetadata.Dialect): { ok: true; columns: string[] } | { ok: false; reason: string } {
  const tokens = ${tokenize}(query, dialect);
  let i = 0;
  // WITH name [(columns)] AS (...), ...: skip to the main query.
  if (isWord(tokens[i], "WITH")) {
    i += 1;
    if (isWord(tokens[i], "RECURSIVE")) i += 1;
    while (i < tokens.length && !isWord(tokens[i], "SELECT")) {
      if (isSymbol(tokens[i], "(")) i = closing(tokens, i);
      i += 1;
    }
  }
  if (isSymbol(tokens[i], "(")) return { ok: false, reason: "the query starts with a parenthesized query" };
  if (!isWord(tokens[i], "SELECT")) return { ok: false, reason: "the query isn't a SELECT" };
  i += 1;
  if (isWord(tokens[i], "DISTINCT", "ALL")) i += 1;
  if (isWord(tokens[i - 1], "DISTINCT") && isWord(tokens[i], "ON") && isSymbol(tokens[i + 1], "(")) i = closing(tokens, i + 1) + 1;

  const items: ${SqlToken}[][] = [];
  let item: ${SqlToken}[] = [];
  for (; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (isSymbol(token, "(")) {
      const end = closing(tokens, i);
      item.push(...tokens.slice(i, end + 1));
      i = end;
      continue;
    }
    if (isWord(token, "FROM", "WHERE", "GROUP", "HAVING", "WINDOW", "ORDER", "LIMIT", "UNION", "EXCEPT", "INTERSECT", "INTO") || isSymbol(token, ";")) break;
    if (isSymbol(token, ",")) {
      items.push(item);
      item = [];
      continue;
    }
    item.push(token);
  }
  items.push(item);

  const columns: string[] = [];
  for (const parts of items) {
    if (parts.length === 0) return { ok: false, reason: "the SELECT list is empty" };
    const last = parts[parts.length - 1];
    if (isSymbol(last, "*")) return { ok: false, reason: "SELECT * takes its columns from the tables when the view is created" };
    if (!isName(last)) return { ok: false, reason: "an expression in the SELECT list has no alias" };
    const before = parts[parts.length - 2];
    // "expr AS alias", "expr alias", "column", "table.column".
    const named =
      parts.length === 1 ||
      isWord(before, "AS") ||
      isSymbol(before, ".") ||
      (before !== undefined && (isName(before) || isSymbol(before, ")")) && !isSymbol(parts[parts.length - 3], "."));
    if (!named) return { ok: false, reason: "an expression in the SELECT list has no alias" };
    columns.push(identifier(query, last, dialect));
  }
  return { ok: true, columns };
}

/** The index of the parenthesis closing the one at \\\`open\\\`. */
function closing(tokens: ${SqlToken}[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i += 1) {
    if (isSymbol(tokens[i], "(")) depth += 1;
    else if (isSymbol(tokens[i], ")")) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

const label = (view: { schema: string | null; name: string }) => (view.schema ? view.schema + "." + view.name : view.name);

/**
 * The installed views that read \\\`view\\\`: from the catalog's dependencies where it lists them, else
 * from the other views' definitions (a name found in one counts). unknown lists the views neither
 * can tell about.
 */
export function viewDependents(view: { schema: string | null; name: string }, views: SchemaMetadata.View[], dialect: SchemaMetadata.Dialect): { dependents: Views.ProposalDependent[]; unknown: string[] } {
  const dependents: Views.ProposalDependent[] = [];
  const unknown: string[] = [];
  for (const other of views) {
    if (other.schema === view.schema && other.name === view.name) continue;
    if (other.dependsOn !== null) {
      if (other.dependsOn.some((dependency) => dependency.kind === "view" && namesObject(dependency, view, dialect))) {
        dependents.push({ schema: other.schema, name: other.name, found: "catalog" });
      }
    } else if (other.definition !== null) {
      const mentioned = ${tokenize}(other.definition, dialect).some(
        (token) => (token.kind === "word" || token.kind === "quoted") && sameIdentifier(identifier(other.definition!, token, dialect), view.name, dialect),
      );
      if (mentioned) dependents.push({ schema: other.schema, name: other.name, found: "definition" });
    } else {
      unknown.push(label(other));
    }
  }
  return { dependents, unknown };
}

function columnChanges(installed: SchemaMetadata.ViewColumn[] | null, proposed: { ok: true; columns: string[] } | { ok: false; reason: string } | null, dialect: SchemaMetadata.Dialect): Views.ProposalColumns {
  const installedColumns = installed ? installed.map((column) => ({ name: column.name, type: column.type })) : null;
  if (proposed === null) return { installed: installedColumns, proposed: null, added: [], removed: installedColumns?.map((column) => column.name) ?? [], undetermined: null };
  if (!proposed.ok) return { installed: installedColumns, proposed: null, added: [], removed: [], undetermined: proposed.reason };
  const has = (list: string[], name: string) => list.some((candidate) => sameIdentifier(candidate, name, dialect));
  const before = installedColumns?.map((column) => column.name) ?? [];
  return {
    installed: installedColumns,
    proposed: proposed.columns,
    added: proposed.columns.filter((name) => !has(before, name)),
    removed: before.filter((name) => !has(proposed.columns, name)),
    undetermined: null,
  };
}

function duplicates(names: string[], dialect: SchemaMetadata.Dialect): string[] {
  return names.filter((name, index) => names.findIndex((other) => sameIdentifier(other, name, dialect)) !== index);
}

export function buildViewProposal(input: Views.ProposalInput, context: ViewProposalContext): ViewProposalResult {
  const { views, tables, dialect } = context;
  let installed: SchemaMetadata.View | null = null;
  if (input.operation !== "create") {
    installed = views.find((view) => view.id === input.id) ?? null;
    if (!installed) return { ok: false, errors: ["This view isn't in the last verified catalog read. Synchronize the views and review again."] };
    if (installed.definition === null) {
      return { ok: false, errors: ["The panel's database user can't read this view's definition, so a change can't be reviewed against it."] };
    }
  }

  let parsed: CreateView | null = null;
  if (input.operation !== "drop") {
    const statements = ${splitStatements}(input.sql, dialect);
    if (statements.length !== 1) return { ok: false, errors: ["Write exactly one CREATE VIEW statement (found " + statements.length + ")."] };
    const result = parseCreateView(statements[0], dialect);
    if (!result.ok) return { ok: false, errors: [result.error] };
    parsed = result.view;
  }

  const errors: string[] = [];
  const notes: string[] = [];
  const name: Views.ProposalViewName = installed ? { schema: installed.schema, name: installed.name } : parsed!.name;

  if (input.operation === "create") {
    const taken = views.filter((view) => namesObject(view, name, dialect)).map(label);
    const tableTaken = tables.filter((table) => namesObject(table, name, dialect)).map(label);
    if (taken.length) errors.push("A view named " + name.name + " already exists (" + taken.join(", ") + "): edit it instead.");
    if (tableTaken.length) errors.push("A table named " + name.name + " already exists (" + tableTaken.join(", ") + ").");
    if (name.schema === null && dialect === "postgresql") notes.push("The view is created in the first schema of the connection's search path.");
  } else if (input.operation === "edit" && (!namesObject(installed!, parsed!.name, dialect) || (parsed!.name.schema !== null && installed!.schema === null))) {
    errors.push("An edit keeps the view's name. To rename it, drop it and create a new view.");
  }

  const proposedColumns = parsed
    ? parsed.columnList
      ? { ok: true as const, columns: parsed.columnList }
      : declaredColumns(parsed.query, dialect)
    : null;
  if (proposedColumns?.ok) {
    const repeated = duplicates(proposedColumns.columns, dialect);
    if (repeated.length) errors.push("The view would have two columns named " + repeated[0] + ".");
  }
  const columns = columnChanges(installed?.columns ?? null, proposedColumns, dialect);

  const { dependents, unknown } = installed ? viewDependents(installed, views, dialect) : { dependents: [], unknown: [] };
  const readers = dependents.map(label);
  if (input.operation === "drop") {
    if (dependents.length) errors.push(label(installed!) + " is read by " + readers.join(", ") + ": drop or change those views first (nothing cascades).");
    if (unknown.length && dialect !== "postgresql") {
      errors.push("Whether " + unknown.join(", ") + " read " + label(installed!) + " can't be told (their definitions aren't readable), so it can't be dropped safely.");
    }
  } else if (input.operation === "edit") {
    if (dependents.length && columns.undetermined) {
      errors.push(label(installed!) + " is read by " + readers.join(", ") + ", and the new columns can't be read from the SQL (" + columns.undetermined + "). Name every column, with an explicit column list or aliases.");
    } else if (dependents.length && columns.removed.length) {
      errors.push("The change removes or renames " + columns.removed.join(", ") + ", which " + readers.join(", ") + " may read. Change those views first (nothing cascades).");
    }
    if (unknown.length && dialect !== "postgresql") {
      errors.push("Whether " + unknown.join(", ") + " read " + label(installed!) + " can't be told (their definitions aren't readable), so it can't be changed safely.");
    }
  }

  // PostgreSQL replaces a view in place only when the existing columns stay first, in order; a view
  // other views read can't be dropped and recreated (nothing cascades), so it must be replaced.
  const replaceInPlace = input.operation === "edit" && (dialect === "mysql" || (dialect === "postgresql" && dependents.length > 0));
  // (A removed column is already refused above.)
  if (input.operation === "edit" && dialect === "postgresql" && replaceInPlace && columns.proposed && columns.removed.length === 0) {
    const before = columns.installed!.map((column) => column.name);
    const keepsPrefix = before.every((column, index) => columns.proposed![index] !== undefined && sameIdentifier(columns.proposed![index], column, dialect));
    if (!keepsPrefix) errors.push("PostgreSQL can only replace a view other views read when its existing columns stay first, in order; new columns go at the end.");
  }
  if (errors.length) return { ok: false, errors };

  const statements: string[] = [];
  if (input.operation === "create") statements.push(createViewStatement(parsed!, dialect, false));
  else if (input.operation === "drop") statements.push(dropViewStatement(installed!, dialect));
  else if (replaceInPlace) statements.push(createViewStatement({ ...parsed!, name }, dialect, true));
  else statements.push(dropViewStatement(installed!, dialect), createViewStatement({ ...parsed!, name }, dialect, false));

  if (input.operation === "edit") {
    notes.push(
      replaceInPlace
        ? dialect === "mysql"
          ? "MySQL replaces the view in place (CREATE OR REPLACE VIEW)."
          : "PostgreSQL replaces the view in place, so the views that read it keep working; it refuses a change to the existing columns' types."
        : "The edit drops and recreates the view in one transaction" + (dialect === "postgresql" ? "; privileges granted on it are dropped with it." : "."),
    );
  }
  if (columns.undetermined) notes.push("The output columns can't be read from the SQL (" + columns.undetermined + "); the views synchronization shows them once the view is created.");
  else if (parsed) notes.push("Column types are known once the view is created; the views synchronization shows them.");
  if (dependents.some((dependent) => dependent.found === "definition")) {
    notes.push("Views that read this one were found by name in their definitions: " + dependents.filter((dependent) => dependent.found === "definition").map(label).join(", ") + ".");
  }
  if (unknown.length && dialect === "postgresql" && input.operation !== "create") {
    notes.push("Whether " + unknown.join(", ") + " read this view can't be told; PostgreSQL itself refuses to drop a view other views read.");
  }

  const proposal: Views.Proposal = {
    format: 1,
    id: "",
    kind: "view",
    project: context.project,
    target: context.target,
    operation: input.operation,
    view: name,
    installed: installed ? { verifiedAt: context.verifiedAt, definition: installed.definition!, columns: installed.columns.map((column) => ({ name: column.name, type: column.type })) } : null,
    proposed: parsed ? { definition: createViewStatement({ ...parsed, name }, dialect, false) } : null,
    columns,
    dependents,
    statements,
    notes,
  };
  return { ok: true, proposal };
}

/** What a proposal's id is computed from: everything but the id. */
export function viewProposalContent(proposal: Views.Proposal): string {
  const { id: _id, ...content } = proposal;
  return ${canonicalJson}(content);
}
`;

export default writeViewProposal;
