import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server")
const relationsData = imp("relationsData@@/lib/schema-metadata")

const writeRelationsRoute = () => {

  return code`
export async function GET() {
  try {
    return ${NextResponse}.json(${relationsData}());
  } catch (err) {
    return ${NextResponse}.json(
      { error: "Failed to parse relations", details: String(err) },
      { status: 500 }
    );
  }
}
  `

}

export default writeRelationsRoute
