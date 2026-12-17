import { code } from "ts-poet";

export default function writeGraphPage() {
  return code`
import GraphContent from "@/components/routes/graph";
import { requireAuth } from "@/lib/auth/require-auth";
import { readGraph } from "@/lib/graph/read";
import { redirect } from "next/navigation";

export default async function GraphPage() {
  try {
    await requireAuth();
  } catch {
    redirect("/login");
  }
  const catalog = await readGraph({ action: "list" });
  const first = catalog.action === "list" && catalog.graphs[0];
  // Let the client query display its normal error and retry controls on a failed first read.
  const initial = first ? await readGraph({ action: "initial", graph: first.id }).catch(() => undefined) : undefined;
  return <GraphContent catalogData={catalog} initialData={initial} />;
}
`;
}
