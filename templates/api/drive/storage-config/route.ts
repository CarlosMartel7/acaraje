import { code, imp } from "ts-poet";
import { StorageProvider } from "../../../../src/shared/storage";

const NextResponse = imp("NextResponse@next/server")

const writeDriveStorageConfig = (storage: StorageProvider) => {

  return code`
export async function GET() {
  const info: Storage.StorageInfo = { driver: "${storage}" };
  return ${NextResponse}.json(info);
}
  `

}

export default writeDriveStorageConfig
