import { Command, Option } from "commander"
import AcarajeInit from "./commands/init"
import AcarajeUpdateSchema, { UpdateSchemaOptions } from "./commands/update-schema"
import AcarajeDesign, { DesignOptions } from "./commands/design"
import { API_LAYERS, ApiLayer } from "./shared/api-layer"

const program = new Command()

program
  .name("acaraje")
  .description("CLI to scaffold a Next.js Acaraje admin panel from a schema")

program
  .command("init")
  .description("Scaffold a Next.js Acaraje admin panel from a schema")
  .addOption(
    new Option("--api <layer>", "API layer the panel's front end uses (skips the prompt)")
      .choices([...API_LAYERS])
  )
  .action(async (opts: { api?: ApiLayer }) => AcarajeInit(opts))

program
  .command("design")
  .description("Manage the panel's acaraje-design.json")
  .option("--init", "Create acaraje-design.json from the current project, asking only whether to use Better Auth")
  .action(async (opts: DesignOptions) => AcarajeDesign(opts))

const UPDATE_SCHEMA_DESCRIPTION =
  "Sync the generated panel with your schema, keeping the routes protected in acaraje-design.json"

const DRY_RUN_DESCRIPTION = "Write the full impact to dry-run.txt without changing any file or the database"

program
  .command("update-schema")
  .description(UPDATE_SCHEMA_DESCRIPTION)
  .option("--dry-run", DRY_RUN_DESCRIPTION)
  .action(async (opts: UpdateSchemaOptions) => AcarajeUpdateSchema(opts))

// `acaraje update schema` predates `update-schema`; it stays as an alias for existing scripts.
const update = program
  .command("update")
  .description("Update parts of a generated Acaraje admin panel")

update
  .command("schema")
  .description(`${UPDATE_SCHEMA_DESCRIPTION} (same as \`acaraje update-schema\`)`)
  .option("--dry-run", DRY_RUN_DESCRIPTION)
  .action(async (opts: UpdateSchemaOptions) => AcarajeUpdateSchema(opts))

program.parse()
