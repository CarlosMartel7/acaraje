import * as p from "@clack/prompts";
import { loadCatalog } from "../registry/catalog";
import { addWhiteboard } from "../whiteboard/add";

export async function WhiteboardAdd(): Promise<void> {
  p.intro("Add a Whiteboard");
  const result = addWhiteboard(process.cwd(), loadCatalog());
  if (!result.ok) {
    p.cancel(result.reason);
    process.exit(1);
  }

  p.log.success(`Created ${result.instance.folder}/`);
  const added = result.dependencies.filter((dependency) => dependency.outcome === "added");
  if (result.dependencyError) p.log.warn(result.dependencyError);
  else if (added.length > 0) {
    p.log.info(`Added to package.json (run \`npm install\`): ${added.map((dependency) => `${dependency.name}@${dependency.wanted}`).join(", ")}`);
  }
  for (const dependency of result.dependencies.filter((dependency) => dependency.outcome === "incompatible")) {
    p.log.warn(`${dependency.name}: the Whiteboard was built for ${dependency.wanted}, the project declares ${dependency.declared}.`);
  }
  p.outro(`Open ${result.instance.route} while \`npm run dev\` runs. Delete ${result.instance.folder}/ when you no longer need it.`);
}

export default WhiteboardAdd;
