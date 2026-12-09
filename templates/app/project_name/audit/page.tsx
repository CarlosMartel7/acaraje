import { code, imp } from "ts-poet";

const AuditLogsContent = imp("AuditLogsContent@@/components/routes/audit");

export const writeAuditPage = () => code`
export default async function AuditLogsPage() {
  return <${AuditLogsContent} />;
}
`;

export default writeAuditPage;
