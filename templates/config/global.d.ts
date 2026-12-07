import { code } from "ts-poet";

export const writeGlobalTypes = () => code`
/**
 * Ambient app types grouped by service. Do not import — use \`Drive.*\`, \`Schema.*\`, etc.
 */

/** Auth — env-based admin session (no Prisma auth models) */
declare namespace Auth {
  interface SessionPayload {
    username: string;
    exp: number;
  }

  interface SessionResponse {
    authenticated: boolean;
    username?: string;
  }
}

/** Drive — MinIO object browser UI */
declare namespace Drive {
  type DriveType = "minio";

  interface SelectedFolder {
    folderId: string;
    name: string;
  }

  interface SelectedFile {
    file: File;
    id: string;
    displayName: string;
    status: "pending" | "uploading" | "success" | "error";
    error?: string;
  }

  interface FolderNode {
    id: string;
    name: string;
    children?: FolderNode[];
    webViewLink?: string;
  }

  interface SelectedItems {
    folders: string[];
    files: string[];
  }
}

/** Storage — MinIO / S3-compatible or Google Cloud Storage object storage */
declare namespace Storage {
  type StorageDriver = "minio" | "gcs";

  interface MinioEnvConfig {
    endPoint: string;
    port: number;
    useSSL: boolean;
    accessKey: string;
    secretKey: string;
    bucket: string;
  }

  interface GcsEnvConfig {
    projectId: string;
    bucket: string;
    /** Emulator override only (e.g. fake-gcs-server: "http://localhost:4443"). Omit for real GCS. */
    apiEndpoint?: string;
  }

  interface FolderRecord {
    id: string;
    name: string;
    parents: string[];
  }

  interface FolderEntry {
    id: string;
    name: string;
  }

  interface FileEntry {
    key: string;
    name: string;
    size: number;
    lastModified: Date;
  }

  interface FolderContentsResult {
    folders: FolderEntry[];
    files: FileEntry[];
  }

  interface StorageFileEntry {
    key: string;
    size: number;
    lastModified: Date;
  }

  interface ObjectStorage {
    ensureBucket(): Promise<void>;
    uploadFile(
      key: string,
      data: Buffer | Uint8Array | import("stream").Readable,
      options?: { contentType?: string; size?: number },
    ): Promise<void>;
    downloadFile(key: string): Promise<Buffer>;
    deleteFile(key: string): Promise<void>;
    listFiles(prefix?: string): Promise<StorageFileEntry[]>;
  }
}

/** Schema — introspection UI (models, enums, fields from API) */
declare namespace Schema {
  interface Field {
    name: string;
    type: string;
    isRequired: boolean;
    isList: boolean;
    isId: boolean;
    isUnique: boolean;
    hasDefault: boolean;
    defaultValue?: string;
    isRelation: boolean;
    attributes: string[];
    /** FK field names when @relation uses \`fields: [...]\` */
    relationFields?: string[];
    /** Set when the field has a trailing \`// @enum A | B | C\` comment (pseudo-enum convention for
     *  providers with no native \`enum\`, e.g. SQLite) — see \`lib/schema-parser.ts\`. */
    pseudoEnumValues?: string[];
  }

  interface Model {
    name: string;
    fields: Field[];
    mapName?: string;
    indexes: string[];
  }

  interface EnumType {
    name: string;
    values: string[];
  }

  interface Relation {
    from: string;
    fromField: string;
    to: string;
    type: "one-to-one" | "one-to-many" | "many-to-one" | "many-to-many";
    /** Pure-SQL foreign keys only: each referencing column (on 'from') and the column it references
     *  (on 'to'), in key order — several pairs for a key that spans several columns. */
    columnPairs?: { from: string; to: string }[];
  }

  interface SchemaData {
    models: Model[];
    enums: EnumType[];
    relations: Relation[];
    datasource: { provider: string; url: string } | null;
    generator: { provider: string } | null;
  }
}

/** Triggers — installed database triggers, read from the catalog (lib/parsed-triggers.ts) */
declare namespace Triggers {
  type Dialect = "postgresql" | "mysql" | "sqlite";
  type Timing = "BEFORE" | "AFTER" | "INSTEAD OF";
  type Event = "INSERT" | "UPDATE" | "DELETE" | "TRUNCATE";
  type Level = "ROW" | "STATEMENT";
  /** Metadata the catalog didn't provide for a trigger it still identified by name and table. */
  type MissingMetadata = "timing" | "events" | "level" | "definition" | "function";

  /** Managed ownership comes only from a marker in the trigger's definition, function or comment,
   *  never from its name. */
  type Ownership =
    | { managed: false }
    | { managed: true; kind: string; version: number; evidence: "comment" | "definition" | "function" };

  /** PostgreSQL only: the function the trigger executes. */
  interface TriggerFunction {
    schema: string | null;
    name: string;
    definition: string | null;
  }

  interface InstalledTrigger {
    /** Stable identity: schema, table and name, each URI-encoded, joined by "/". */
    id: string;
    name: string;
    schema: string | null;
    table: string;
    timing: Timing | null;
    /** Empty when the events couldn't be read ("events" is then in \`missing\`). */
    events: Event[];
    level: Level | null;
    /** null when the dialect has no notion of a disabled trigger. */
    enabled: boolean | null;
    definition: string | null;
    function: TriggerFunction | null;
    ownership: Ownership;
    missing: MissingMetadata[];
  }

  interface Catalog {
    dialect: Dialect;
    triggers: InstalledTrigger[];
    /** What this dialect's catalog can and can't show, for the panel to explain. */
    capabilities: string[];
    /** Catalog rows without a name or table, which can't be shown as a trigger. */
    unidentified: number;
  }

  type ParsedTriggers =
    | { status: "verified"; inspectedAt: string; catalog: Catalog }
    | { status: "unavailable"; reason: string };

  /** Which page lists a trigger: Audit Triggers shows managed audit triggers, Triggers the rest. */
  type Scope = "general" | "audit";

  /** A trigger as the list shows it: its SQL stays in the detail view. */
  type TriggerSummary = Omit<InstalledTrigger, "definition" | "function"> & {
    hasDefinition: boolean;
    functionName: string | null;
  };

  type TriggerList =
    | {
        status: "verified";
        inspectedAt: string;
        dialect: Dialect;
        capabilities: string[];
        unidentified: number;
        triggers: TriggerSummary[];
        /** Whether this server may prepare trigger changes (local development only). */
        changesAllowed: boolean;
      }
    | { status: "unavailable"; reason: string };

  /** Where a proposal applies, without credentials: host, port and database, or the SQLite file. */
  interface ProposalTarget {
    dialect: Dialect;
    database: string;
  }

  interface ProposalTriggerName {
    schema: string | null;
    table: string;
    name: string;
  }

  /** A PostgreSQL function the change creates, replaces, drops or deliberately keeps. */
  interface ProposalDependency {
    kind: "function";
    schema: string | null;
    name: string;
    action: "create-or-replace" | "drop" | "keep";
    /** Other installed triggers that execute the same function. */
    usedBy: string[];
  }

  /** A reviewed trigger change, as the panel writes it to .acaraje/trigger-proposals/<id>.json. */
  interface Proposal {
    format: 1;
    /** The first 16 hex digits of the SHA-256 of the rest of the proposal, as canonical JSON. */
    id: string;
    project: string;
    target: ProposalTarget;
    operation: "create" | "edit" | "remove";
    trigger: ProposalTriggerName;
    /** The installed state the proposal was reviewed against; null for a new trigger. */
    installed: { inspectedAt: string; definition: string | null; functionDefinition: string | null } | null;
    proposed: { definition: string; functionDefinition: string | null } | null;
    /** The statements the change runs, in order. */
    statements: string[];
    dependencies: ProposalDependency[];
    notes: string[];
  }

  type ProposalInput =
    | { operation: "create"; sql: string; functionSql?: string }
    | { operation: "edit"; id: string; sql: string; functionSql?: string }
    | { operation: "remove"; id: string; dropFunction?: boolean };

  interface ProposalReview {
    proposal: Proposal;
    /** Set once the proposal was saved for the CLI. */
    saved: { file: string; command: string } | null;
  }
}

/** Dashboard — stats overview */
declare namespace Dashboard {
  interface DashboardStats {
    totalModels: number;
    totalEnums: number;
    totalFields: number;
    totalRelations: number;
    totalIndexes: number;
    modelsWithMap: number;
    topFieldTypes: { type: string; count: number }[];
    relationTypeCount: {
      "one-to-one": number;
      "one-to-many": number;
      "many-to-one": number;
      "many-to-many": number;
    };
    modelsOverview: {
      name: string;
      fieldCount: number;
      relationCount: number;
      recordCount: number;
    }[];
  }
}

/** PrismaSchema — \`lib/schema-parser\` (raw Prisma file AST) */
declare namespace PrismaSchema {
  interface PrismaField {
    name: string;
    type: string;
    isRequired: boolean;
    isList: boolean;
    isId: boolean;
    isUnique: boolean;
    hasDefault: boolean;
    defaultValue?: string;
    isRelation: boolean;
    relationFields?: string[];
    attributes: string[];
    /** Set when the field has a trailing \`// @enum A | B | C\` comment (pseudo-enum convention for
     *  providers with no native \`enum\`, e.g. SQLite) — see \`lib/schema-parser.ts\`. */
    pseudoEnumValues?: string[];
    rawLine: string;
  }

  interface PrismaModel {
    name: string;
    fields: PrismaField[];
    mapName?: string;
    indexes: string[];
  }

  interface PrismaEnum {
    name: string;
    values: string[];
  }

  interface PrismaRelation {
    from: string;
    fromField: string;
    to: string;
    type: "one-to-one" | "one-to-many" | "many-to-one" | "many-to-many";
    /** Pure-SQL foreign keys only: each referencing column (on 'from') and the column it references
     *  (on 'to'), in key order — several pairs for a key that spans several columns. */
    columnPairs?: { from: string; to: string }[];
  }

  interface ParsedSchema {
    models: PrismaModel[];
    enums: PrismaEnum[];
    relations: PrismaRelation[];
    datasource: {
      provider: string;
      url: string;
    } | null;
    generator: {
      provider: string;
    } | null;
    rawContent: string;
  }
}

/** Relations — graph / API relation shape */
declare namespace Relations {
  interface Relation {
    from: string;
    fromField: string;
    to: string;
    type: "one-to-one" | "one-to-many" | "many-to-one" | "many-to-many";
  }
}

/** Boards — manually-configured dashboard pages and chart widgets */
declare namespace Boards {
  type ChartType = "pie" | "bar" | "line" | "stat" | "table";
  type AggregateOp = "sum" | "avg" | "min" | "max";
  type Op = "count" | AggregateOp;

  interface EqualsFilter {
    /** Boolean / enum / relation-FK field on the target model. */
    field: string;
    /** Relation-FK -> related record's id. */
    value: string | number | boolean;
  }

  /** One level, reused by Line's Y, Bar's Y (same-model branch), and both legs of Stat's divide. */
  interface SimpleMetric {
    model: string;
    op: Op;
    /** Required iff op !== "count"; numeric field on \`model\`. */
    field?: string;
    filter?: EqualsFilter;
  }

  interface PieMetric {
    chartType: "pie";
    model: string;
    /** Enum-typed field on \`model\` (e.g. \`role\`). */
    field: string;
  }

  interface LineMetric {
    chartType: "line";
    model: string;
    /** DateTime field on \`model\`. */
    dateField: string;
    bucket: "day" | "week" | "month" | "year";
    /** y.model === model */
    y: SimpleMetric;
  }

  interface BarYTarget {
    /** undefined = same model as X's bucket model. Otherwise: an isRelation&&isList field
     *  name on X's model, pointing at the model actually being measured. */
    via?: string;
    op: Op;
    /** Numeric field on the target model (X's model, or via's target). */
    field?: string;
    /** field belongs to the target model. */
    filter?: EqualsFilter;
  }

  interface BarMetric {
    chartType: "bar";
    model: string;
    /** X bucket field — enum-typed field on \`model\`. */
    field: string;
    y: BarYTarget;
  }

  interface StatSimpleMetric {
    chartType: "stat";
    mode: "simple";
    metric: SimpleMetric;
  }
  interface StatDivideMetric {
    chartType: "stat";
    mode: "divide";
    numerator: SimpleMetric;
    denominator: SimpleMetric;
  }
  type StatMetric = StatSimpleMetric | StatDivideMetric;

  type MetricSpec = PieMetric | BarMetric | LineMetric | StatMetric;

  type WidgetSize = "1x1" | "2x2" | "3x3";

  /** Optional presentation overrides for a widget. */
  interface WidgetDisplay {
    /** Shown under the title. */
    subtitle?: string;
    /** Primary / single-series color (CSS color). */
    color?: string;
    /** Multi-series palette by index (CSS colors). */
    colors?: string[];
    /** X-axis title (bar, line). */
    xAxisLabel?: string;
    /** Y-axis title (bar, line). */
    yAxisLabel?: string;
    /** Map data series labels → custom legend / header labels. */
    seriesLabels?: Record<string, string>;
  }

  interface WidgetConfig {
    id: string;
    title: string;
    /** Grid footprint on the 4×3 board canvas. Stat widgets must be 1×1. */
    size?: WidgetSize;
    /** Subtitle, colors, axis titles, series label overrides. */
    display?: WidgetDisplay;
    /** chartType lives only here (metric.chartType) — not duplicated at the top level. */
    metric: MetricSpec;
    order: number;
  }

  interface Page {
    id: string;
    slug: string;
    name: string;
    order: number;
    widgets: WidgetConfig[];
  }

  interface ConfigFile {
    pages: Page[];
  }

  /** Normalized response from the widget-data route, uniform regardless of metric shape —
   *  rendering only ever branches on chartType. */
  interface SeriesResult {
    label: string;
    points: { bucket: string; value: number }[];
  }

  interface WidgetDataResponse {
    chartType: ChartType;
    series: SeriesResult[];
    meta?: { generatedAt: string; note?: string };
  }
}

/** Seeder — fake data generation rules */
declare namespace Seeder {
  type GeneratorKind = "default" | "faker" | "int" | "float" | "boolean" | "enum" | "fixed" | "skip" | "override";

  /** Field type the "Ignore Typing" override pretends the field has. */
  type OverrideType = "String" | "Int" | "BigInt" | "Float" | "Decimal" | "Boolean" | "DateTime" | "Json" | "Enum";

  interface DefaultGenerator {
    kind: "default";
  }

  interface FakerGenerator {
    kind: "faker";
    /** Dot path on \`@faker-js/faker\`, e.g. \`internet.email\`. */
    path: string;
  }

  interface IntGenerator {
    kind: "int";
    min?: number;
    max?: number;
  }

  interface FloatGenerator {
    kind: "float";
    min?: number;
    max?: number;
    fractionDigits?: number;
  }

  interface BooleanGenerator {
    kind: "boolean";
    /** 0–1 chance of true when \`value\` is not set. */
    trueChance?: number;
    value?: boolean;
  }

  interface EnumGenerator {
    kind: "enum";
    /** Subset of enum values; omit to use all schema values. */
    values?: string[];
  }

  interface FixedGenerator {
    kind: "fixed";
    value: string | number | boolean | null;
  }

  interface SkipGenerator {
    kind: "skip";
  }

  /** Generators that can be nested inside an OverrideGenerator (no further nesting). */
  type BaseGenerator =
    | DefaultGenerator
    | FakerGenerator
    | IntGenerator
    | FloatGenerator
    | BooleanGenerator
    | EnumGenerator
    | FixedGenerator
    | SkipGenerator;

  interface OverrideGenerator {
    kind: "override";
    /** Field type to generate as, bypassing the field's real Prisma type. */
    overrideType: OverrideType;
    /** Manually entered pool, used when overrideType is "Enum". */
    enumValues?: string[];
    /** Generator applied under overrideType instead of the field's real type. */
    rule?: BaseGenerator;
  }

  type FieldGenerator = BaseGenerator | OverrideGenerator;

  /** Per-model field generator overrides keyed by field name. */
  type ModelRules = Record<string, FieldGenerator>;

  interface ConfigFile {
    /** Chance (0–1) to leave optional fields null. Default 0.3. */
    optionalNullChance?: number;
    /** Model name → field name → generator rule. */
    models: Record<string, ModelRules>;
  }
}

/** Crud — CRUD operations */
declare namespace Crud {
  type RecordRow = Record<string, any>;

  interface PageData {
    records: RecordRow[];
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
  }

  type FilterOperator = "contains" | "startsWith" | "endsWith" | "equals" | "not" | "gt" | "gte" | "lt" | "lte";

  /** One comparison on a field of the model being filtered. */
  interface FilterCondition {
    type?: "condition";
    field: string;
    operator: FilterOperator;
    /** Always a string on the wire; parsed server-side per the field's kind. */
    value: string;
  }

  /** Children combined with AND ("and") or OR ("or"); 'not' negates the whole group. */
  interface FilterGroup {
    type: "group";
    combinator: "and" | "or";
    not?: boolean;
    children: FilterNode[];
  }

  /**
   * Conditions on related records. For a collection (to-many) relation: "some" = at least one
   * related record matches, "every" = all of them do, "none" = none does. For a to-one relation,
   * "some" = the related record matches and "none" = it doesn't (or there is none). Without
   * 'where' (or with an empty one) it tests the relation itself: "some" = not empty / set,
   * "none" = empty / not set.
   */
  interface RelationFilter {
    type: "relation";
    relation: string;
    mode: "some" | "every" | "none";
    where?: FilterGroup;
  }

  type FilterNode = FilterCondition | FilterGroup | RelationFilter;

  /** What list endpoints accept: a filter tree, or (URLs from before groups existed) a flat list of AND-ed conditions. */
  type FilterInput = FilterGroup | FilterCondition[];

  type SortOrder = "asc" | "desc";

  interface OptionsPage {
    options: { value: string; label: string }[];
    hasMore: boolean;
  }
}

/** Ui — shared primitives */
declare namespace Ui {
  type ButtonProps = import("react").ComponentPropsWithoutRef<"button"> & {
    asChild?: boolean;
    variant?: "default" | "destructive" | "outline" | "secondary" | "ghost" | "link";
    size?: "default" | "sm" | "lg" | "icon" | "icon-sm";
  };
}
`;

export default writeGlobalTypes;
