import { code, imp } from "ts-poet";

const TriggersContent = imp("TriggersContent@@/components/routes/triggers")

export const writeTriggersPage = () => code`
export default function TriggersPage() {
  return <${TriggersContent} scope="general" />;
}
`.toString({ prefix: '"use client";' });

export default writeTriggersPage;
