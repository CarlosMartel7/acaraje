import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server")
const STORAGE_INFO = imp("STORAGE_INFO@@/lib/storage")

// The provider and access mode the panel was generated for (lib/storage/info.ts).
const writeDriveStorageConfig = () => {

  return code`
export async function GET() {
  return ${NextResponse}.json(${STORAGE_INFO});
}
  `

}

export default writeDriveStorageConfig
