import * as p from "@clack/prompts";
import { loadCatalog } from "../registry/catalog";
import { dependencyProblem } from "../registry/install";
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
  for (const problem of result.dependencies.map(dependencyProblem)) {
    if (problem) p.log.warn(`${problem}. package.json was not changed for it.`);
  }
  p.outro(`Open ${result.instance.route} while \`npm run dev\` runs. Delete ${result.instance.folder}/ when you no longer need it.`);
}

export default WhiteboardAdd;
