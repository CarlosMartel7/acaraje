import fs from 'fs'
import path from 'path'
import writePresetContract from '../../templates/lib/presets/contract'
import writePresetSources from '../../templates/lib/presets/sources'

// Saved Table Presets, under lib/presets/: the shared document's contract and the check of a preset
// against its table's current metadata. Neither depends on the schema, so only init writes them.
export function generatePresets(baseDir: string = process.cwd()): void {
  const presetsDir = path.join(baseDir, "lib", "presets")
  fs.mkdirSync(presetsDir, { recursive: true })
  fs.writeFileSync(path.join(presetsDir, "contract.ts"), writePresetContract().toString())
  fs.writeFileSync(path.join(presetsDir, "sources.ts"), writePresetSources().toString())
}
