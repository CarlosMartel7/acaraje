// The structured declarations of a schema.prisma: for each model, the table it maps to, with its
// columns (database names, after @map), primary key, unique constraints, indexes and foreign keys.
// Composite keys keep the order they are declared in. Prisma declares no CHECK constraints and no
// generated columns, so those lists stay empty. A block attribute this reader doesn't understand
// is kept as written in the table's `unparsed` list.

type Table = SchemaMetadata.Table;

export type PrismaBlock = { name: string; lines: string[] };

/** One `@name(args)` / `@@name(args)` attribute; `args` is the text inside the parentheses. */
type Attribute = { name: string; args: string | null; text: string };

const ACTIONS: Record<string, SchemaMetadata.ReferentialAction> = {
  Cascade: "CASCADE",
  Restrict: "RESTRICT",
  NoAction: "NO ACTION",
  SetNull: "SET NULL",
  SetDefault: "SET DEFAULT",
};

// Field attributes that are understood (or carry nothing for the table) and so never unparsed.
const KNOWN_FIELD_ATTRIBUTES = /^@(id|unique|default|relation|map|updatedAt|ignore|db\.[\w]+)$/;

// The end (exclusive) of the balanced group opening at `start`, skipping "..." strings.
function closingParen(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      continue;
    }
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

/** The attributes in a line of model code, in order. */
export function prismaAttributes(code: string): Attribute[] {
  const attributes: Attribute[] = [];
  let i = 0;
  while (i < code.length) {
    if (code[i] === '"') {
      i++;
      while (i < code.length && code[i] !== '"') i += code[i] === "\\" ? 2 : 1;
      i++;
      continue;
    }
    const match = code[i] === "@" ? /^@@?[\w.]+/.exec(code.slice(i)) : null;
    if (!match) {
      i++;
      continue;
    }
    const start = i;
    let end = i + match[0].length;
    let args: string | null = null;
    if (code[end] === "(") {
      const close = closingParen(code, end);
      args = code.slice(end + 1, close - 1);
      end = close;
    }
    attributes.push({ name: match[0], args, text: code.slice(start, end) });
    i = end;
  }
  return attributes;
}

// Splits at top-level commas, keeping strings, lists and calls whole.
function splitArgs(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      continue;
    }
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** An attribute's arguments: the positional ones in order, and the named ones by name. */
function attributeArgs(args: string | null): { positional: string[]; named: Record<string, string> } {
  const positional: string[] = [];
  const named: Record<string, string> = {};
  for (const part of splitArgs(args ?? "")) {
    const match = /^(\w+)\s*:\s*([\s\S]+)$/.exec(part);
    if (match) named[match[1]] = match[2].trim();
    else positional.push(part);
  }
  return { positional, named };
}

const unquote = (text: string | undefined): string | null => {
  const match = text ? /^"((?:[^"\\]|\\.)*)"$/.exec(text.trim()) : null;
  return match ? match[1].replace(/\\(.)/g, "$1") : null;
};

/** The elements of a `[a, b(sort: Desc)]` list. */
function listElements(text: string | undefined): string[] {
  const trimmed = text?.trim() ?? "";
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [];
  return splitArgs(trimmed.slice(1, -1));
}

export function prismaRelationArguments(field: string) {
  const relation = prismaAttributes(field).find((attribute) => attribute.name === "@relation");
  const { positional, named } = attributeArgs(relation?.args ?? null);
  return {
    name: unquote(named.name ?? positional[0]),
    fields: listElements(named.fields),
    references: listElements(named.references),
  };
}

type FieldInfo = {
  name: string;
  column: string;
  type: string;
  optional: boolean;
  list: boolean;
  attributes: Attribute[];
  code: string;
};

type ModelInfo = { name: string; table: string; schema: string | null; fields: FieldInfo[]; blockAttributes: Attribute[] };

function stripComment(line: string): string {
  // `//` inside a string (e.g. a URL default) is not a comment.
  let inString = false;
  for (let i = 0; i < line.length - 1; i++) {
    if (line[i] === '"' && line[i - 1] !== "\\") inString = !inString;
    else if (!inString && line[i] === "/" && line[i + 1] === "/") return line.slice(0, i).trim();
  }
  return line.trim();
}

function modelInfo(block: PrismaBlock): ModelInfo {
  const fields: FieldInfo[] = [];
  const blockAttributes: Attribute[] = [];
  for (const raw of block.lines) {
    const code = stripComment(raw);
    if (!code) continue;
    if (code.startsWith("@@")) {
      blockAttributes.push(...prismaAttributes(code));
      continue;
    }
    const match = /^(\w+)\s+([\w.]+(?:\([^)]*\))?)(\[\])?(\?)?/.exec(code);
    if (!match) continue;
    const attributes = prismaAttributes(code.slice(match[0].length));
    const mapped = unquote(attributeArgs(attributes.find((a) => a.name === "@map")?.args ?? null).positional[0]);
    fields.push({
      name: match[1],
      column: mapped ?? match[1],
      type: match[2],
      list: match[3] === "[]",
      optional: match[4] === "?",
      attributes,
      code,
    });
  }
  const mapName = unquote(attributeArgs(blockAttributes.find((a) => a.name === "@@map")?.args ?? null).positional[0]);
  const schema = unquote(attributeArgs(blockAttributes.find((a) => a.name === "@@schema")?.args ?? null).positional[0]);
  return { name: block.name, table: mapName ?? block.name, schema, fields, blockAttributes };
}

const sortDirection = (sort: string | undefined): SchemaMetadata.Direction | null =>
  sort === "Desc" ? "DESC" : sort === "Asc" ? "ASC" : null;

/**
 * The declared tables of a schema.prisma, by model name. `blocks` are the model blocks the parser
 * keeps; relations to models outside them (or to enums) are not foreign keys.
 */
export function declarePrismaTables(blocks: PrismaBlock[]): Map<string, Table> {
  const models = blocks.map(modelInfo);
  const byName = new Map(models.map((model) => [model.name, model]));
  const tables = new Map<string, Table>();

  for (const model of models) {
    const columnOf = (field: string) => model.fields.find((f) => f.name === field)?.column ?? field;
    const table: Table = {
      schema: model.schema,
      name: model.table,
      columns: [],
      primaryKey: null,
      uniques: [],
      checks: [],
      indexes: [],
      foreignKeys: [],
      unparsed: [],
    };

    for (const field of model.fields) {
      const target = byName.get(field.type);
      const relation = field.attributes.find((a) => a.name === "@relation");
      if (target) {
        // A relation field: a foreign key when it names its fields, never a column.
        if (!relation) continue;
        const args = attributeArgs(relation.args);
        const fields = listElements(args.named.fields);
        const references = listElements(args.named.references);
        if (fields.length === 0) continue;
        const targetColumn = (name: string) => target.fields.find((f) => f.name === name)?.column ?? name;
        table.foreignKeys.push({
          name: unquote(args.named.map),
          columns: fields.map(columnOf),
          references: { schema: target.schema, table: target.table, columns: references.length ? references.map(targetColumn) : null },
          onDelete: ACTIONS[args.named.onDelete ?? ""] ?? null,
          onUpdate: ACTIONS[args.named.onUpdate ?? ""] ?? null,
        });
        continue;
      }
      if (field.attributes.some((a) => a.name === "@ignore")) continue;

      const nativeType = field.attributes.find((a) => a.name.startsWith("@db."));
      const defaultAttribute = field.attributes.find((a) => a.name === "@default");
      const defaultValue = defaultAttribute ? attributeArgs(defaultAttribute.args).positional[0] ?? null : null;
      table.columns.push({
        name: field.column,
        field: field.name,
        type: `${nativeType ? nativeType.text.slice("@db.".length) : field.type}${field.list ? "[]" : ""}`,
        nullable: field.optional,
        default: defaultValue,
        generated: null,
        autoIncrement: defaultValue !== null && /^(autoincrement|sequence)\(/.test(defaultValue),
      });

      const id = field.attributes.find((a) => a.name === "@id");
      if (id) table.primaryKey = { name: unquote(attributeArgs(id.args).named.map), columns: [field.column] };
      const unique = field.attributes.find((a) => a.name === "@unique");
      if (unique) table.uniques.push({ name: unquote(attributeArgs(unique.args).named.map), columns: [field.column] });
      for (const attribute of field.attributes) {
        if (!KNOWN_FIELD_ATTRIBUTES.test(attribute.name)) table.unparsed.push(`${field.name}: ${attribute.text}`);
      }
    }

    for (const attribute of model.blockAttributes) {
      const args = attributeArgs(attribute.args);
      // @@id([a, b]) or @@id(fields: [a, b]); `map` names the database constraint, `name` only the client API.
      const elements = listElements(args.named.fields ?? args.positional[0]);
      const elementColumn = (element: string) => {
        const match = /^(\w+)(?:\(([\s\S]*)\))?$/.exec(element);
        if (!match) return null;
        const options = attributeArgs(match[2] ?? null).named;
        return { column: columnOf(match[1]), direction: sortDirection(options.sort) };
      };
      const parsed = elements.map(elementColumn);
      const complete = parsed.length > 0 && parsed.every((element) => element !== null);
      const columns = parsed.filter((element) => element !== null).map((element) => element!.column);

      switch (attribute.name) {
        case "@@map":
        case "@@schema":
        case "@@ignore":
          break;
        case "@@id":
          if (complete) table.primaryKey = { name: unquote(args.named.map), columns };
          else table.unparsed.push(attribute.text);
          break;
        case "@@unique":
          if (complete) table.uniques.push({ name: unquote(args.named.map), columns });
          else table.unparsed.push(attribute.text);
          break;
        case "@@index":
        case "@@fulltext":
          if (!complete) {
            table.unparsed.push(attribute.text);
            break;
          }
          table.indexes.push({
            name: unquote(args.named.map),
            unique: false,
            columns: parsed.map((element) => ({ column: element!.column, expression: null, direction: element!.direction })),
            predicate: null,
            method: attribute.name === "@@fulltext" ? "FULLTEXT" : args.named.type ?? null,
          });
          break;
        default:
          table.unparsed.push(attribute.text);
      }
    }

    tables.set(model.name, table);
  }

  return tables;
}
