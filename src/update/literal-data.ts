// Reads the object literal ts-poet writes into lib/parsed-schema.ts as data, never as code. Only
// what the generator produces is accepted: objects (quoted or plain keys), arrays, strings in
// single or double quotes with JSON-style escapes, numbers, true, false, null and undefined (which
// ts-poet writes for properties the parser left unset), with optional trailing commas. Anything else — a call, an operator, a template literal, a getter, a comment —
// is a syntax error, so nothing in the file can run.

export class LiteralSyntaxError extends Error {}

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0" };

export function parseLiteral(text: string): unknown {
  let pos = 0;

  const fail = (expected: string): never => {
    const found = pos < text.length ? JSON.stringify(text[pos]) : "end of input";
    throw new LiteralSyntaxError(`expected ${expected} at position ${pos}, found ${found}`);
  };

  const skipWhitespace = () => {
    while (pos < text.length && /\s/.test(text[pos])) pos++;
  };

  const parseString = (): string => {
    const quote = text[pos];
    pos++;
    let value = "";
    while (pos < text.length && text[pos] !== quote) {
      const char = text[pos];
      if (char === "\n" || char === "\r") fail(`closing ${quote}`);
      if (char !== "\\") {
        value += char;
        pos++;
        continue;
      }
      const escape = text[pos + 1];
      pos += 2;
      if (escape === undefined) fail("an escape sequence");
      if (escape in ESCAPES) {
        value += ESCAPES[escape];
      } else if (escape === "u" && text[pos] === "{") {
        const end = text.indexOf("}", pos);
        const hex = end === -1 ? "" : text.slice(pos + 1, end);
        if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) fail("a unicode escape");
        value += String.fromCodePoint(parseInt(hex, 16));
        pos = end + 1;
      } else if (escape === "u" || escape === "x") {
        const length = escape === "u" ? 4 : 2;
        const hex = text.slice(pos, pos + length);
        if (!new RegExp(`^[0-9a-fA-F]{${length}}$`).test(hex)) fail(`a ${escape === "u" ? "unicode" : "hex"} escape`);
        value += String.fromCharCode(parseInt(hex, 16));
        pos += length;
      } else if (escape === "\n") {
        // A line continuation inside a string adds nothing.
      } else {
        // \\ \' \" \/ \` and any other escaped character stand for themselves.
        value += escape;
      }
    }
    if (text[pos] !== quote) fail(`closing ${quote}`);
    pos++;
    return value;
  };

  const parseNumber = (): number => {
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(pos));
    if (!match) fail("a number");
    pos += match![0].length;
    return Number(match![0]);
  };

  const parseKey = (): string => {
    if (text[pos] === '"' || text[pos] === "'") return parseString();
    const match = /^[A-Za-z_$][\w$]*/.exec(text.slice(pos));
    if (!match) fail("a property name");
    pos += match![0].length;
    return match![0];
  };

  const parseObject = (): Record<string, unknown> => {
    pos++; // {
    // A null prototype, so keys such as "__proto__" stay ordinary data.
    const object: Record<string, unknown> = Object.create(null);
    skipWhitespace();
    while (text[pos] !== "}") {
      const key = parseKey();
      skipWhitespace();
      if (text[pos] !== ":") fail('":"');
      pos++;
      const value = parseValue();
      // An `undefined` property is an unset one.
      if (value !== undefined) object[key] = value;
      skipWhitespace();
      if (text[pos] === ",") {
        pos++;
        skipWhitespace();
      } else if (text[pos] !== "}") {
        fail('"," or "}"');
      }
    }
    pos++; // }
    return object;
  };

  const parseArray = (): unknown[] => {
    pos++; // [
    const array: unknown[] = [];
    skipWhitespace();
    while (text[pos] !== "]") {
      array.push(parseValue());
      skipWhitespace();
      if (text[pos] === ",") {
        pos++;
        skipWhitespace();
      } else if (text[pos] !== "]") {
        fail('"," or "]"');
      }
    }
    pos++; // ]
    return array;
  };

  const parseValue = (): unknown => {
    skipWhitespace();
    const char = text[pos];
    if (char === "{") return parseObject();
    if (char === "[") return parseArray();
    if (char === '"' || char === "'") return parseString();
    if (char === "-" || (char >= "0" && char <= "9")) return parseNumber();
    for (const [word, value] of [["true", true], ["false", false], ["null", null], ["undefined", undefined]] as const) {
      if (text.startsWith(word, pos) && !/[\w$]/.test(text[pos + word.length] ?? "")) {
        pos += word.length;
        return value;
      }
    }
    return fail("a value");
  };

  const value = parseValue();
  skipWhitespace();
  if (pos !== text.length) fail("end of input");
  return value;
}
