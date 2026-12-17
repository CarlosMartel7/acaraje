import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { sanitizeProjectName } from './generate-folders'

import writeDockerCompose, { DbProvider, StorageProvider } from '../../templates/config/docker-compose.yml'
import writeEnvFile from '../../templates/config/.env'
import writeEnvExample from '../../templates/config/.env.example'
import writePackageJson from '../../templates/config/package.json'
import writeTsconfigJson from '../../templates/config/tsconfig.json'
import writeTailwindConfig from '../../templates/config/tailwind.config.js'
import writeProxy, { writeBetterAuthProxy } from '../../templates/config/proxy'
import writeNextConfig from '../../templates/config/next.config.js'
import writePostcssConfig from '../../templates/config/postcss.config.js'
import writeVitestConfig from '../../templates/config/vitest.config.mts'
import writeInstrumentation from '../../templates/config/instrumentation'
import writeGlobalTypes from '../../templates/config/global.d'
import { ApiLayer } from '../shared/api-layer'
import { betterAuthEnv } from '../auth/foundation'
import { ResolvedBetterAuth } from '../auth/validate'

// Relative output path (project root) -> the write function producing that file's content.
// Every config file is project-agnostic except docker-compose.yml, package.json (its kysely
// driver dependency), and proxy.ts (its protected-route base path), which are built
// separately below since they depend on choices the user actually made.
const STATIC_CONFIG_FILES: Record<string, () => { toString(): string }> = {
  'tsconfig.json': writeTsconfigJson,
  'tailwind.config.js': writeTailwindConfig,
  'next.config.js': writeNextConfig,
  'postcss.config.js': writePostcssConfig,
  'vitest.config.mts': writeVitestConfig,
  'instrumentation.ts': writeInstrumentation,
  'global.d.ts': writeGlobalTypes,
}

export function generateConfigFiles(
  name: string,
  dbProvider: DbProvider,
  storage: StorageProvider,
  docker: boolean,
  username: string,
  password: string,
  api: ApiLayer = "rest",
  baseDir: string = process.cwd(),
  // Set for a Better Auth panel: its dependencies, .env, .env.example and proxy differ, and
  // `username`/`password` are unused (accounts live in the database).
  betterAuth?: ResolvedBetterAuth,
): void {
  fs.mkdirSync(baseDir, { recursive: true })

  for (const [fileName, write] of Object.entries(STATIC_CONFIG_FILES)) {
    fs.writeFileSync(path.join(baseDir, fileName), write().toString())
  }
  fs.writeFileSync(path.join(baseDir, ".env.example"), writeEnvExample(betterAuth ? "better-auth" : "env").toString())

  fs.writeFileSync(
    path.join(baseDir, "package.json"),
    writePackageJson(dbProvider, api, betterAuth ? "better-auth" : "env").toString(),
  )

  // The protected-route base path must match app/<projectName>/... — never hardcoded to "acaraje".
  const projectName = sanitizeProjectName(name)
  fs.writeFileSync(
    path.join(baseDir, "proxy.ts"),
    (betterAuth ? writeBetterAuthProxy(projectName) : writeProxy(projectName)).toString(),
  )

  if (betterAuth) {
    // Keeps the database URL and signing secret init already wrote and checked the database with.
    fs.writeFileSync(path.join(baseDir, ".env"), betterAuthEnv(betterAuth, { provider: storage, docker }, baseDir))
  } else {
    const authSecret = crypto.randomBytes(32).toString("base64")
    fs.writeFileSync(
      path.join(baseDir, ".env"),
      writeEnvFile(dbProvider, { provider: storage, docker }, username, password, authSecret).toString(),
    )
  }

  // Only write a docker-compose.yml when the user said they'd actually use Docker locally.
  if (docker && !["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"].some(file => fs.existsSync(path.join(baseDir, file)))) {
    fs.writeFileSync(path.join(baseDir, "docker-compose.yml"), writeDockerCompose(dbProvider, storage).toString())
  }
}
