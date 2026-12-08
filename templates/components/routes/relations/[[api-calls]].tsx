import { code, imp } from "ts-poet";

const useRelations = imp("useRelations@@/query/hooks/use-relations")

export const writeRelationsApiCalls = () => code`
export default function AcarajeCalls_relations() {
  const { data, isLoading } = ${useRelations}();

  return {
    allRelations: data?.relations || [],
    databaseOnly: data?.databaseOnly || [],
    verification: data?.verification ?? null,
    loading: isLoading,
  };
}
`;

export default writeRelationsApiCalls;
