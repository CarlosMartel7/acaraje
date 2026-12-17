import { Command, Option } from "commander"
import AcarajeInit from "./commands/init"
import AcarajeUpdateSchema, { UpdateSchemaOptions } from "./commands/update-schema"
import AcarajeDesign, { DesignOptions } from "./commands/design"
import AcarajeTriggers, { TriggersOptions, TriggersSyncCommand } from "./commands/triggers"
import AcarajeViews, { ViewsOptions, ViewsSyncCommand } from "./commands/views"
import { API_LAYERS, ApiLayer } from "./shared/api-layer"
import { ComponentAdd, ComponentList } from "./commands/component"
import WhiteboardAdd from "./commands/whiteboard"

import { authCommand } from "./commands/auth"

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

// Trigger changes reviewed in the panel's Triggers and Audit Triggers pages.
const triggers = program
  .command("triggers")
  .description("Prepare and apply trigger changes reviewed in the panel")

triggers
  .command("prepare <id>")
  .description("Check a saved proposal, write its migration file, then offer to apply it to the database")
  .option("--prepare-only", "Write the migration file without offering to apply it")
  .action(async (id: string, opts: TriggersOptions) => AcarajeTriggers("prepare", id, opts))

triggers
  .command("apply <id>")
  .description("Apply a prepared proposal to the database, after checking it still applies and asking for confirmation")
  .action(async (id: string) => AcarajeTriggers("apply", id))

triggers
  .command("sync")
  .description("Read the installed triggers again after SQL changed outside the panel, and report what changed")
  .action(async () => TriggersSyncCommand())

// View changes reviewed in the panel's local SQL manager (Database Views, in a panel started with next dev).
const views = program
  .command("views")
  .description("Prepare and apply view changes reviewed in the panel")

views
  .command("prepare <id>")
  .description("Check a saved view proposal, write its migration file, then offer to apply it to the database")
  .option("--prepare-only", "Write the migration file without offering to apply it")
  .action(async (id: string, opts: ViewsOptions) => AcarajeViews("prepare", id, opts))

views
  .command("apply <id>")
  .description("Apply a prepared view proposal to the database, after checking it still applies and asking for confirmation")
  .action(async (id: string) => AcarajeViews("apply", id))

views
  .command("sync")
  .description("Read the installed views again after SQL changed outside the panel, and report what changed")
  .action(async () => ViewsSyncCommand())

// The Component Registry bundled with this version of the CLI.
const component = program
  .command("component")
  .description("Install editable dashboard components from the Acaraje Registry")

component
  .command("add <ids...>")
  .description("Copy components (and the shared files they need) into components/acaraje/ and add missing dependencies to package.json")
  .action(async (ids: string[]) => ComponentAdd(ids))

component
  .command("list")
  .description("List the components this version of the CLI can install")
  .action(() => ComponentList())

// Development-only Whiteboards inside an existing panel.
const whiteboard = program
  .command("whiteboard")
  .description("Manage development-only Whiteboards in the panel")

whiteboard
  .command("add")
  .description("Add a Whiteboard at the first free app/<panel>/whiteboard, whiteboard-1, … folder and print its URL")
  .action(async () => WhiteboardAdd())

const auth = program.command("auth").description("Manage Better Auth in a generated panel")
auth.command("create-admin").description("Create a new panel administrator").action(() => authCommand("create-admin"))
auth.command("sync").description("Review and apply the current Better Auth settings").action(() => authCommand("sync"))

program.hook("preAction", () => {
  if (process.env.NODE_ENV === "production" || (process.env.ACARAJE_DEV_TOOLS ?? "true") !== "true") {
    program.error("Development tools disabled. Set ACARAJE_DEV_TOOLS=true in your local shell outside production.");
  }
});

program.parseAsync().catch(error => {
  program.error(error instanceof Error ? error.message : String(error));
})
