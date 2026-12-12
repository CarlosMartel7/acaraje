import { code, imp } from "ts-poet";

const AuditLogsContent = imp("AuditLogsContent@@/components/routes/audit");

export const writeAuditPage = () => code`
type Search = Record<string, string | string[] | undefined>;

const one = (value: string | string[] | undefined): string => (typeof value === "string" ? value : "");

/**
 * Links into the log (a record's History tab) name an event to open (?event=) and the filters to
 * start from (?table=, ?record=). The event's detail is read through its own protected endpoint.
 */
export default async function AuditLogsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  const event = Number(one(search.event));
  return (
    <${AuditLogsContent}
      initialTable={one(search.table)}
      initialRecord={one(search.record)}
      initialEvent={Number.isSafeInteger(event) && event > 0 ? event : null}
    />
  );
}
`;

export default writeAuditPage;
