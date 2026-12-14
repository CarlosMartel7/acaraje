import { registrySource } from "../registry/source";

export const writeWhiteboardPage = registrySource(`
import { WhiteboardEditor } from "./_components/editor";

export default function WhiteboardPage() {
  return <WhiteboardEditor />;
}
`);

export default writeWhiteboardPage;
