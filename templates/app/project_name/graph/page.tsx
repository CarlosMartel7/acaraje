import { code } from "ts-poet";

export default function writeGraphPage() {
  return code`
import GraphContent from "@/components/routes/graph";

export default function GraphPage() {
  return <GraphContent />;
}
`;
}
