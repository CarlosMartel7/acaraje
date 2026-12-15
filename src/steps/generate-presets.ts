import fs from 'fs'
import path from 'path'
import { ApiLayer } from '../shared/api-layer'
import writePresetContract from '../../templates/lib/presets/contract'
import writePresetSources from '../../templates/lib/presets/sources'
import writePresetStore from '../../templates/lib/presets/store'
import writeTableState from '../../templates/lib/presets/table-state'
import writePresetsRoute from '../../templates/api/presets/route'
import writePresetRoute from '../../templates/api/presets/[id]/route'
import writePresetsRouter from '../../templates/trpc/routers/presets'

// Saved Table Presets, under lib/presets/: the shared document's contract, the check of a preset
// against its table's current metadata, the tables' addresses (table-state.ts), and the server
// store that keeps the document in the panel's private storage (named by lib/storage/protected.ts,
// which generate-storage writes). Served by app/api/presets/** (REST) or
// server/trpc/routers/presets.ts (tRPC); the hooks are generate-query's, the controls
// components/presets/. None of it depends on the schema, so only init writes it.
export function generatePresets(api: ApiLayer = "rest", baseDir: string = process.cwd()): void {
  const presetsDir = path.join(baseDir, "lib", "presets")
  fs.mkdirSync(presetsDir, { recursive: true })
  fs.writeFileSync(path.join(presetsDir, "contract.ts"), writePresetContract().toString())
  fs.writeFileSync(path.join(presetsDir, "sources.ts"), writePresetSources().toString())
  fs.writeFileSync(path.join(presetsDir, "table-state.ts"), writeTableState().toString())
  fs.writeFileSync(path.join(presetsDir, "store.ts"), writePresetStore().toString())

  if (api === "trpc") {
    const routersDir = path.join(baseDir, "server", "trpc", "routers")
    fs.mkdirSync(routersDir, { recursive: true })
    fs.writeFileSync(path.join(routersDir, "presets.ts"), writePresetsRouter().toString())
    return
  }
  const routeDir = path.join(baseDir, "app", "api", "presets")
  fs.mkdirSync(path.join(routeDir, "[id]"), { recursive: true })
  fs.writeFileSync(path.join(routeDir, "route.ts"), writePresetsRoute().toString())
  fs.writeFileSync(path.join(routeDir, "[id]", "route.ts"), writePresetRoute().toString())
}
