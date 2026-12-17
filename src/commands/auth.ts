import fs from "fs";
import path from "path";
import * as p from "@clack/prompts";
import { loadUpdateConfig } from "../update/config";
import { readGeneratedSchema } from "../update/generated-state";
import { authModelNames } from "../auth/panel-schema";
import { parseCurrentSchema } from "../update/plan";
import { isBetterAuth } from "../shared/design-config";
import { validateBetterAuth } from "../auth/validate";
import { authFingerprint, readAuthFingerprint } from "../auth/fingerprint";
import { writeUserFields } from "../auth/user-fields";
import { runAuthScript } from "../auth/foundation";
import { generateAuth } from "../steps/generate-auth";
import { createFirstAdminOrExit } from "./init";
import writeLoginForm, { betterAuthLoginField } from "../../templates/components/routes/login/login-form";
import writeSidebar from "../../templates/components/sidebar";
import writeDynamicForm from "../../templates/components/routes/crud/dynamic-form";

function checkDatabase() {
  const result = runAuthScript("check");
  if (!result.ok) throw new Error("Better Auth database check failed. " +
    ("problems" in result ? result.problems.join("\n") : "error" in result ? result.error : "Check your schema."));
}

export async function authCommand(action: "sync" | "create-admin") {
  const loaded = loadUpdateConfig();
  if (!loaded.ok) throw new Error(loaded.message);
  const { design, orm, panelName } = loaded.config;
  const fingerprint = readAuthFingerprint(process.cwd());
  if (!isBetterAuth(design) || !fingerprint) throw new Error("Run in an existing Better Auth panel.");
  const schema = parseCurrentSchema(loaded.config);
  const validation = validateBetterAuth(design.AUTH.config, schema, design.DATABASE.config);
  if (!validation.ok) throw new Error(validation.issues.join("\n"));
  const { resolved } = validation;
  const config = resolved.config;
  if (action === "create-admin") {
    if (fingerprint !== authFingerprint(resolved, orm)) throw new Error("Review the changed settings with npx acaraje auth sync first.");
    checkDatabase();
    await createFirstAdminOrExit(config, true);
    return;
  }

  const generated = readGeneratedSchema(process.cwd());
  if (!generated.ok) throw new Error(generated.message);
  const exposed = new Set(generated.schema.models.map(model => model.name));
  for (const name of authModelNames(config)) {
    if (exposed.has(name)) throw new Error("Remove generic CRUD access to " + name + " before using it for authentication.");
  }

  const stage = fs.mkdtempSync(".acaraje-auth-review-");
  try {
    generateAuth(stage, { resolved, orm, panelName });
    writeUserFields(stage, schema, config);
    const files = new Map<string, string | null>();
    for (const file of fs.readdirSync(stage, { recursive: true, encoding: "utf8" })) {
      const target = path.join(stage, file);
      if (fs.statSync(target).isFile()) files.set(file, fs.readFileSync(target, "utf8"));
    }
    files.set("components/routes/login/login-form.tsx", writeLoginForm({ ...betterAuthLoginField(config.signIn.identifiers), registration: !!config.registration }).toString());
    if (!fs.existsSync("components/user-list.tsx")) {
      files.set("components/sidebar.tsx", writeSidebar(true).toString());
      files.set("components/routes/crud/dynamic-form.tsx", writeDynamicForm(true).toString());
    }
    const register = "app/register/page.tsx";
    if (!config.registration && fs.existsSync(register) && fs.readFileSync(register,"utf8").startsWith("// Acaraje registration")) files.set(register,null);
    const previous = new Map<string, string | null>();
    for (const [file, content] of files) {
      const old = fs.existsSync(file) ? fs.readFileSync(file,"utf8") : null;
      if (old === content) continue;
      previous.set(file, old);
      p.log.info((old === null ? "Create " : content === null ? "Remove " : "Replace ") + file);
    }
    if (!previous.size) return p.log.info("Authentication is up to date.");
    p.log.info(JSON.stringify(config,null,2));
    if (await p.confirm({ message: "Apply these settings and replace the listed files, including local edits? A backup will be saved.", initialValue:false }) !== true) return;
    const backup = fs.mkdtempSync(".acaraje-auth-backup-");
    for (const [file, old] of previous) {
      if (old === null) continue;
      const dest = path.join(backup, file + ".bak");
      fs.mkdirSync(path.dirname(dest), {recursive:true});
      fs.writeFileSync(dest,old);
    }
    p.log.info("Backup: " + backup);
    function write(file: string, data: string | null) {
      if (data === null) fs.rmSync(file,{force:true});
      else {
        fs.mkdirSync(path.dirname(file),{recursive:true});
        fs.writeFileSync(file,data);
      }
    }
    try {
      for (const file of previous.keys()) write(file, files.get(file)!);
      checkDatabase();
    } catch (error) {
      for (const [file, old] of previous) write(file,old);
      throw error;
    }
    p.log.success("Authentication updated. Run npx acaraje update-schema to refresh panel metadata.");
  } finally {
    fs.rmSync(stage,{recursive:true,force:true});
  }
}
