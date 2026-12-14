import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server");
const readStats = imp("readStats@@/lib/stats");

export default function writeStatsRoute() {
  return code`
export async function GET() {
  try {
    return ${NextResponse}.json(await ${readStats}());
  } catch {
    return ${NextResponse}.json({ error: "Failed to fetch stats" }, { status: 500 });
  }
}
`;
}
