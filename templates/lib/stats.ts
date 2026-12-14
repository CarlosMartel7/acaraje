import { code, imp } from "ts-poet";

const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const countRecords = imp("countRecords@@/lib/model-store");
const databaseReachable = imp("canReachDatabase@@/lib/model-store");

export default function writeStats() {
  return code`
export async function readStats(): Promise<Dashboard.DashboardStats> {
  const totalFields = ${parsedSchema}.models.reduce((acc, m) => acc + m.fields.length, 0);
  const totalRelations = ${parsedSchema}.relations.length;
  const totalIndexes = ${parsedSchema}.models.reduce((acc, m) => acc + m.indexes.length, 0);
  const modelsWithMap = ${parsedSchema}.models.filter((m) => m.mapName).length;

  const fieldTypeDistribution: Record<string, number> = {};
  for (const model of ${parsedSchema}.models) {
    for (const field of model.fields) {
      fieldTypeDistribution[field.type] = (fieldTypeDistribution[field.type] || 0) + 1;
    }
  }

  const topFieldTypes = Object.entries(fieldTypeDistribution)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([type, count]) => ({ type, count }));

  const relationTypeCount = {
    "one-to-one": ${parsedSchema}.relations.filter((r) => r.type === "one-to-one").length,
    "one-to-many": ${parsedSchema}.relations.filter((r) => r.type === "one-to-many").length,
    "many-to-one": ${parsedSchema}.relations.filter((r) => r.type === "many-to-one").length,
    "many-to-many": ${parsedSchema}.relations.filter((r) => r.type === "many-to-many").length,
  };

  const databaseReachable = await ${databaseReachable}();
  const modelsOverview = [];
  for (const model of ${parsedSchema}.models) {
    let recordCount: number | null = null;
    if (databaseReachable) {
      try {
        recordCount = await ${countRecords}(model.name);
      } catch {
        // A reachable database can still be missing an individual table or permission.
      }
    }
    modelsOverview.push({
      name: model.name,
      fieldCount: model.fields.length,
      relationCount: model.fields.filter((field) => field.isRelation).length,
      recordCount,
    });
  }

  return {
    totalModels: ${parsedSchema}.models.length,
    totalEnums: ${parsedSchema}.enums.length,
    totalFields,
    totalRelations,
    totalIndexes,
    modelsWithMap,
    topFieldTypes,
    relationTypeCount,
    databaseReachable,
    modelsOverview,
  };
}
`;
}
