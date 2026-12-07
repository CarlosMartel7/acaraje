import { code, imp } from "ts-poet";
import { StorageProvider, storageIdentifier } from "../../../../src/shared/storage";

const NextRequest = imp("NextRequest@next/server")
const NextResponse = imp("NextResponse@next/server")

const writeDriveFolders = (storage: StorageProvider) => {
  const Storage = storageIdentifier(storage)

  const listFoldersFlat = imp(`list${Storage}FoldersFlat@@/lib/storage`)
  const createFolder = imp(`create${Storage}Folder@@/lib/storage`)
  const deleteFolderRecursive = imp(`delete${Storage}FolderRecursive@@/lib/storage`)

  return code`
export async function GET() {
  try {
    const records = await ${listFoldersFlat}();
    const folders = records.map((f) => ({
      id: f.id,
      name: f.name,
      parents: f.parents,
      webViewLink: undefined as string | undefined,
    }));
    return ${NextResponse}.json({ folders });
  } catch (err) {
    console.error("Drive list folders error:", err);
    return ${NextResponse}.json(
      { error: err instanceof Error ? err.message : "Failed to list folders" },
      { status: 500 }
    );
  }
}

export async function POST(request: ${NextRequest}) {
  try {
    const body = await request.json().catch(() => ({}));
    const name = (body.name as string) || "Test Folder";
    const rawParent = body.parentId as string | undefined;
    const parentId = rawParent && rawParent !== "root" ? rawParent : undefined;
    const created = await ${createFolder}(parentId, name);
    return ${NextResponse}.json({
      id: created.id,
      name: created.name,
      webViewLink: undefined,
    });
  } catch (err) {
    console.error("Drive create folder error:", err);
    return ${NextResponse}.json(
      { error: err instanceof Error ? err.message : "Failed to create folder" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: ${NextRequest}) {
  try {
    const folderId = request.nextUrl.searchParams.get("folderId");
    if (!folderId) {
      return ${NextResponse}.json({ error: "Missing folderId" }, { status: 400 });
    }
    await ${deleteFolderRecursive}(folderId);
    return ${NextResponse}.json({ success: true });
  } catch (err) {
    console.error("Drive delete folder error:", err);
    return ${NextResponse}.json(
      { error: err instanceof Error ? err.message : "Failed to delete folder" },
      { status: 500 }
    );
  }
}
  `

}

export default writeDriveFolders
