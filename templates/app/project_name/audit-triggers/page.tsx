import { code, imp } from "ts-poet";

const TriggersContent = imp("TriggersContent@@/components/routes/triggers")

export const writeAuditTriggersPage = () => code`
export default function AuditTriggersPage() {
  return <${TriggersContent} scope="audit" />;
}
`.toString({ prefix: '"use client";' });

export default writeAuditTriggersPage;
