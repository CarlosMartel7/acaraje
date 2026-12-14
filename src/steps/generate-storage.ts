import fs from 'fs'
import path from 'path'
import writeStorageLibIndex from '../../templates/lib/storage/index'
import writeStoragePaths from '../../templates/lib/storage/paths'
import writeStorageErrors from '../../templates/lib/storage/errors'
import writeStorageInfo from '../../templates/lib/storage/info'
import writeStorageDelete from '../../templates/lib/storage/delete'
import writeStorageUpload from '../../templates/lib/storage/upload'
import writeStorageDelivery from '../../templates/lib/storage/delivery'
import writeStorageFileUrl from '../../templates/lib/storage/file-url'
import writeStorageProtected, { INSTALLATION_FILE, newInstallationFile } from '../../templates/lib/storage/protected'
import writeDriveFile from '../../templates/api/drive/file/route'
import writeMinioConfig from '../../templates/lib/storage/minio/config'
import writeMinioStorage from '../../templates/lib/storage/minio/storage'
import writeMinioContents from '../../templates/lib/storage/minio/contents'
import writeMinioFolders from '../../templates/lib/storage/minio/folders'
import writeGcsConfig from '../../templates/lib/storage/gcs/config'
import writeGcsStorage from '../../templates/lib/storage/gcs/storage'
import writeGcsContents from '../../templates/lib/storage/gcs/contents'
import writeGcsFolders from '../../templates/lib/storage/gcs/folders'
import writeDriveContents from '../../templates/api/drive/contents/route'
import writeDriveDelete from '../../templates/api/drive/delete/route'
import writeDriveFolders from '../../templates/api/drive/folders/route'
import writeDriveStorageConfig from '../../templates/api/drive/storage-config/route'
import writeDriveUpload from '../../templates/api/drive/upload/route'
import writeVercelBlobConfig from '../../templates/lib/storage/vercel-blob/config'
import writeVercelBlobStorage from '../../templates/lib/storage/vercel-blob/storage'
import writeVercelBlobContents from '../../templates/lib/storage/vercel-blob/contents'
import writeVercelBlobFolders from '../../templates/lib/storage/vercel-blob/folders'
import writeDriveRouter from '../../templates/trpc/routers/drive'
import { ApiLayer } from '../shared/api-layer'
import { StorageSettings } from '../shared/storage'

type GeneratedCode = { toString(): string }

// The four provider-specific lib/storage files; the rest of the storage code is shared.
function driverFiles(settings: StorageSettings): Record<string, GeneratedCode> {
  switch (settings.provider) {
    case "minio":
      return {
        "config.ts": writeMinioConfig(),
        "storage.ts": writeMinioStorage(),
        "contents.ts": writeMinioContents(),
        "folders.ts": writeMinioFolders(),
      }
    case "gcs":
      return {
        "config.ts": writeGcsConfig(),
        "storage.ts": writeGcsStorage(),
        "contents.ts": writeGcsContents(),
        "folders.ts": writeGcsFolders(),
      }
    case "vercel-blob":
      return {
        "config.ts": writeVercelBlobConfig(settings.access),
        "storage.ts": writeVercelBlobStorage(),
        "contents.ts": writeVercelBlobContents(),
        "folders.ts": writeVercelBlobFolders(),
      }
  }
}

export function generateStorage(settings: StorageSettings, api: ApiLayer = "rest", baseDir: string = process.cwd()): void {
  const storage = settings.provider
  const libDir = path.join(baseDir, "lib", "storage")
  const driveDir = path.join(baseDir, "app", "api", "drive")

  fs.mkdirSync(libDir, { recursive: true })

  fs.writeFileSync(path.join(libDir, "index.ts"), writeStorageLibIndex(storage).toString())
  fs.writeFileSync(path.join(libDir, "paths.ts"), writeStoragePaths().toString())
  fs.writeFileSync(path.join(libDir, "errors.ts"), writeStorageErrors().toString())
  fs.writeFileSync(path.join(libDir, "info.ts"), writeStorageInfo(settings).toString())
  fs.writeFileSync(path.join(libDir, "delete.ts"), writeStorageDelete(storage).toString())
  fs.writeFileSync(path.join(libDir, "upload.ts"), writeStorageUpload(storage).toString())
  fs.writeFileSync(path.join(libDir, "delivery.ts"), writeStorageDelivery(storage).toString())
  fs.writeFileSync(path.join(libDir, "file-url.ts"), writeStorageFileUrl().toString())
  // The panel's own stored files (the preset document), which Drive never writes or deletes. They are
  // named after this installation's id, created once and kept, so installations sharing a store
  // keep separate files.
  fs.writeFileSync(path.join(libDir, "protected.ts"), writeStorageProtected().toString())
  const installationFile = path.join(baseDir, INSTALLATION_FILE)
  if (!fs.existsSync(installationFile)) fs.writeFileSync(installationFile, newInstallationFile())
  for (const [fileName, code] of Object.entries(driverFiles(settings))) {
    fs.writeFileSync(path.join(libDir, fileName), code.toString())
  }

  // Files are served by a route in both flavors: a tRPC procedure can't stream a file.
  const writeRoute = (routeName: string, code: { toString(): string }) => {
    const routeDir = path.join(driveDir, routeName)
    fs.mkdirSync(routeDir, { recursive: true })
    fs.writeFileSync(path.join(routeDir, "route.ts"), code.toString())
  }
  writeRoute("file", writeDriveFile())

  // Every other drive endpoint (upload included — it takes FormData as its input) lives in one
  // tRPC "drive" router in that flavor.
  if (api === "trpc") {
    const routersDir = path.join(baseDir, "server", "trpc", "routers")
    fs.mkdirSync(routersDir, { recursive: true })
    fs.writeFileSync(path.join(routersDir, "drive.ts"), writeDriveRouter(storage).toString())
    return
  }

  const routeFiles: Record<string, ReturnType<typeof writeDriveContents>> = {
    contents: writeDriveContents(),
    delete: writeDriveDelete(),
    folders: writeDriveFolders(storage),
    "storage-config": writeDriveStorageConfig(),
    upload: writeDriveUpload(),
  }

  for (const [routeName, code] of Object.entries(routeFiles)) writeRoute(routeName, code)
}
