import { code } from "ts-poet";

export default function writeGraphLoading() {
  return code`
import { GraphSkeleton } from "@/components/routes/graph/skeleton";

export default function Loading() {
  return <GraphSkeleton />;
}
`;
}
