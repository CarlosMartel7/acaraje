import fs from "fs";
import path from "path";
import { BetterAuthConfig } from "../shared/design-config";

// Only a single FK to the user's primary key can be populated with a user ID.
export function writeUserFields(dir: string, schema: PrismaSchema.ParsedSchema, auth: BetterAuthConfig) {
  const keys: string[] = [];
  for (const relation of schema.relations) {
    if (Object.values(auth.models).some(model => model.model === relation.from) || relation.to !== auth.models.user.model) continue;
    const field = schema.models.find(m => m.name === relation.from)?.fields.find(f => f.name === relation.fromField);
    const pairs = relation.columnPairs;
    if (pairs?.length === 1 && pairs[0].to === "id") keys.push(relation.from + "." + pairs[0].from);
    else if (!pairs && field?.relationFields?.length === 1 && /references\s*:\s*\[\s*id\s*\]/.test(field.rawLine ?? "")) {
      keys.push(relation.from + "." + field.relationFields[0]);
    }
  }
  fs.mkdirSync(path.join(dir,"lib/auth"), { recursive: true });
  fs.writeFileSync(path.join(dir,"lib/auth/user-fields.ts"), "export const userFields: string[] = " + JSON.stringify(keys) + ";\n");
}
