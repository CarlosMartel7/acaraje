import { code } from "ts-poet";
import { StorageProvider, storageIdentifier } from "../../../src/shared/storage";

export const writeStorageLibIndex = (storage: StorageProvider) => {
  const id = storageIdentifier(storage)

  // Vercel Blob has no client object or bucket: the SDK's functions take the store's credentials
  // from the environment, and the store itself exists before the panel starts.
  const driver =
    storage === "vercel-blob"
      ? code`
export {
    get${id}Storage,
    get${id}Storage as getObjectStorage,
    ensure${id}StoreReady,
    ensure${id}StoreReady as ensureBucketReady,
    ${id}Storage
} from "./storage";`
      : code`
export {
    get${id}Storage,
    get${id}Storage as getObjectStorage,
    ensure${id}BucketReady,
    ensure${id}BucketReady as ensureBucketReady,
    get${id}Client,
    ${id}Storage
} from "./storage";`

  // Driver-specific names stay available for direct access, aliased to the generic names that
  // the storage-agnostic consumers (templates/api/drive/*) actually import from "@/lib/storage".
  return code`${driver}
export {
    get${id}Config,
    get${id}Config as getStorageConfig
} from "./config"
export {
    listFolderContents,
    listFolderContents as listStorageFolderContents
} from "./contents"
export {
    list${id}FoldersFlat,
    list${id}FoldersFlat as listStorageFoldersFlat,
    create${id}Folder,
    create${id}Folder as createStorageFolder,
    delete${id}FolderRecursive,
    delete${id}FolderRecursive as deleteStorageFolderRecursive
} from "./folders"

export { deletableFolderPrefix, normalizeFolderPrefix, sanitizeObjectName, sanitizeFolderSegment } from "./paths";
export { deleteStorageSelection, type StorageDeletion } from "./delete";
export { STORAGE_INFO, getStorageInfo, getUploadLimitBytes, isPrivateStorage } from "./info";
export {
  readBoundedUploadBody,
  readUploadForm,
  uploadDriveFile,
  fieldUploadRestrictions,
  UPLOAD_FRAMING_ALLOWANCE_BYTES,
  type DriveUpload,
  type UploadRestrictions,
  type DriveUploadResult,
} from "./upload";
export { assertFileKey, describeDriveFile, resolveFileUrl, serveDriveFile } from "./delivery";
export { driveFileUrl } from "./file-url";
export { assertDeletable, assertWritableKey, installationId, isReservedKey, overlapsReservedFolder, presetDocumentKey, protectedStorageKeys } from "./protected";
export {
    FileTooLargeError,
    PartialDeletionError,
    ReplaceUnsupportedError,
    StorageConfigurationError,
    StorageConflictError,
    StorageRequestError,
    StorageUnavailableError,
    isKnownStorageError,
    storageErrorMessage,
    storageErrorStatus
} from "./errors";
    `

}

export default writeStorageLibIndex
