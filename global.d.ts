/**
 * Ambient app types grouped by service. Do not import — use `Drive.*`, `Schema.*`, etc.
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

/** Drive — object browser UI for the panel's storage provider */
declare namespace Drive {
  type DriveType = Storage.StorageDriver;

  interface SelectedFolder {
    folderId: string;
    name: string;
  }

  interface SelectedFile {
    file: File;
    id: string;
    displayName: string;
    status: "pending" | "uploading" | "success" | "error" | "conflict";
    error?: string;
    /** Set when a file already exists at the upload's path: what's there now. */
    conflict?: Storage.FileConflict;
    /** The version of the existing file the admin reviewed and chose to replace. */
    replaceVersion?: string;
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

/** Storage — MinIO / S3-compatible, Google Cloud Storage or Vercel Blob object storage */
declare namespace Storage {
  type StorageDriver = "minio" | "gcs" | "vercel-blob";

  /** Vercel Blob store access: private files need the store's credentials to be read. */
  type BlobAccess = "private" | "public";

  /** The provider the panel was generated for and who can open its files, as
   *  /api/drive/storage-config reports it. MinIO and GCS files are always private. */
  interface StorageInfo {
    driver: StorageDriver;
    access: BlobAccess;
    /** Largest file Drive uploads accept, in bytes; null when the panel sets no limit. */
    uploadLimitBytes: number | null;
    /** Whether an existing file can be replaced: only on stores that enforce the reviewed version. */
    replaceSupported: boolean;
  }

  /** A store-assigned tag that changes on every write to a path (ETag, or GCS generation). */
  interface FileVersion {
    version: string;
    size: number;
    lastModified: Date;
  }

  /** A stored file's version and the content type it was stored with. */
  interface StoredFileInfo extends FileVersion {
    contentType: string;
  }

  /** What a Drive upload answers: the stored file, or the file already at its path. */
  type UploadResult =
    | { status: "uploaded"; file: { id: string; name: string; mimeType: string; size: string; version: string } }
    | { status: "conflict"; message: string; conflict: FileConflict };

  /** The file already at an upload's path, for the admin to review before replacing it. */
  interface FileConflict {
    key: string;
    name: string;
    version: string;
    size: number;
    lastModified: string;
  }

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

  /** Credentials come from the server environment (BLOB_READ_WRITE_TOKEN), never from here. */
  interface VercelBlobConfig {
    access: BlobAccess;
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
    /** The file's direct URL, which anyone can open, on a public Vercel Blob store; absent on
     *  private stores, whose files are served by the panel at /api/drive/file. */
    publicUrl?: string;
  }

  /** A stored file opened for reading. */
  interface OpenedFile {
    body: ReadableStream<Uint8Array>;
    /** Length in bytes, or null when the store didn't say. */
    size: number | null;
    contentType: string;
    version: string;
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
    /** The file's current version, or null when nothing is stored at `key`. */
    statFile(key: string): Promise<FileVersion | null>;
    /** The file's version and content type, read without its contents; null when nothing is stored at `key`. */
    fileInfo(key: string): Promise<StoredFileInfo | null>;
    /** The file's contents as a stream, or null when nothing is stored at `key`. */
    openFile(key: string): Promise<OpenedFile | null>;
    /** The file's direct URL on a public store (no credentials in it), or null on a private one. */
    publicUrl(key: string): Promise<string | null>;
    /**
     * Writes `key` only if it is still in the state the caller saw: absent (`ifVersion: null`) or
     * at that version. Throws StorageConflictError, carrying what is there now, otherwise.
     */
    writeFile(key: string, data: Buffer, options: { contentType?: string; ifVersion: string | null }): Promise<FileVersion>;
    /**
     * Whether the store itself refuses a write whose `ifVersion` is no longer current. Where it
     * doesn't, replacing a file can't be made safe, so writeFile refuses `ifVersion` writes.
     */
    supportsConditionalReplace(): boolean;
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
    /** FK field names when @relation uses `fields: [...]` */
    relationFields?: string[];
    /** Set when the field has a trailing `// @enum A | B | C` comment (pseudo-enum convention for
     *  providers with no native `enum`, e.g. SQLite) — see `lib/schema-parser.ts`. */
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

  interface SchemaData {
    models: Model[];
    enums: EnumType[];
    relations: PrismaSchema.PrismaRelation[];
    datasource: { provider: string; url: string } | null;
    generator: { provider: string } | null;
  }

  /** What the Schemas endpoints return: the schema plus its published metadata. */
  interface SchemasResponse extends SchemaData {
    /** Tables, keys, constraints and indexes, declared and as the last catalog read verified them. */
    metadata: SchemaMetadata.Snapshot;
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
    /** Empty when the events couldn't be read ("events" is then in `missing`). */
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

  /** A reviewed change to one general trigger. */
  interface GeneralProposal {
    format: 1;
    /** The first 16 hex digits of the SHA-256 of the rest of the proposal, as canonical JSON. */
    id: string;
    kind: "general";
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

  type AuditOperation = "INSERT" | "UPDATE" | "DELETE";

  /** What a table's capture triggers record, as the guided editor configures it. */
  interface AuditCaptureSettings {
    operations: AuditOperation[];
    /** The columns whose values are kept, in table order. */
    fields: string[];
    mode: "Detailed" | "Summary";
    /** Summary only: also keep each changed record's key. */
    summaryKeys: boolean;
  }

  /** A managed audit trigger as it was installed when a proposal was reviewed. */
  interface ProposalInstalledTrigger {
    schema: string | null;
    table: string;
    name: string;
    definition: string | null;
    functionDefinition: string | null;
  }

  /** A reviewed change to one table's audit capture: its managed audit triggers, all together. */
  interface AuditProposal {
    format: 1;
    id: string;
    kind: "audit";
    project: string;
    target: ProposalTarget;
    /** enable: the table had no capture; edit: its capture changes; disable: its triggers are removed. */
    operation: "enable" | "edit" | "disable";
    table: { schema: string | null; name: string };
    /** The installed capture the proposal was reviewed against. */
    installed: { inspectedAt: string; capture: AuditCaptureSettings | null; triggers: ProposalInstalledTrigger[] };
    /** The capture after the change; null when it is disabled. */
    capture: AuditCaptureSettings | null;
    /** What changes in what is recorded, in plain words. */
    effect: string[];
    statements: string[];
    dependencies: ProposalDependency[];
    notes: string[];
  }

  /** A reviewed trigger change, as the panel writes it to .acaraje/trigger-proposals/<id>.json. */
  type Proposal = GeneralProposal | AuditProposal;

  type ProposalInput =
    | { operation: "create"; sql: string; functionSql?: string }
    | { operation: "edit"; id: string; sql: string; functionSql?: string }
    | { operation: "remove"; id: string; dropFunction?: boolean }
    /** Configure a table's audit capture; capture null disables it. */
    | { operation: "audit"; table: string; capture: AuditCaptureSettings | null };

  /** Whether the database has the AuditLogs table audit capture writes to. */
  type AuditSetupState =
    | { state: "ready" }
    | { state: "unconfigured" }
    | { state: "incompatible"; missing: string[] }
    | { state: "unknown"; reason: string };

  interface AuditColumnOption {
    name: string;
    /** Why the column's values are never kept, whatever is selected. */
    excluded: "credential" | "binary" | null;
  }

  /** The installed capture of a table, read from its managed audit triggers. */
  type AuditInstalled =
    | { status: "none" }
    /**
     * `verified` is false when the triggers record no checksum, so their settings couldn't be
     * checked against their SQL.
     */
    | { status: "configured"; capture: AuditCaptureSettings; triggers: string[]; verified: boolean }
    /** The triggers exist, but the guided editor can't represent what they do. */
    | { status: "unreadable"; reason: string; triggers: string[] };

  /** A table the Audit Triggers page can configure capture for. */
  interface AuditTableOption {
    table: string;
    schema: string | null;
    /** The panel's model for the table; null when only the catalog knows it (capture can only be disabled). */
    model: string | null;
    columns: AuditColumnOption[];
    primaryKey: string[];
    /** Whether record keys can be kept: no part of the primary key is a credential or binary column. */
    keysAllowed: boolean;
    /** Why capture can't be configured for the table, if it can't. */
    unavailable: string | null;
    installed: AuditInstalled;
  }

  type AuditCaptureOverview =
    | {
        status: "verified";
        inspectedAt: string;
        setup: AuditSetupState;
        /** Where the README explains how to create the AuditLogs table. */
        setupGuide: string;
        tables: AuditTableOption[];
        changesAllowed: boolean;
      }
    | { status: "unavailable"; reason: string };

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
    databaseReachable: boolean;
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
      recordCount: number | null;
    }[];
  }
}

/**
 * SchemaMetadata — tables, keys, constraints and indexes as the project schema declares them.
 * Every list keeps the declared order (composite keys keep their column order). A null detail was
 * not stated by the source; text the parser could not interpret is kept, as written, in unparsed.
 */
declare namespace SchemaMetadata {
  type ReferentialAction = "CASCADE" | "RESTRICT" | "NO ACTION" | "SET NULL" | "SET DEFAULT";
  type Direction = "ASC" | "DESC";

  interface Column {
    /** The column's name in the database (a Prisma field's @map, or the field name). */
    name: string;
    /** The panel field it backs, when it backs one (Prisma field names can differ from columns). */
    field: string | null;
    /** The type as written: a SQL type, or a Prisma type (its native @db type when given). */
    type: string | null;
    nullable: boolean | null;
    /** The default expression as written, e.g. "CURRENT_TIMESTAMP" or "autoincrement()". */
    default: string | null;
    /** The expression of a generated (computed) column. */
    generated: string | null;
    autoIncrement: boolean;
  }

  /** A primary key or UNIQUE constraint: its columns in key order. */
  interface Key {
    name: string | null;
    columns: string[];
  }

  interface Check {
    name: string | null;
    /** The column a column-level CHECK was written on. */
    column: string | null;
    expression: string;
  }

  /** One indexed element: a column, or an expression. */
  interface IndexColumn {
    column: string | null;
    expression: string | null;
    direction: Direction | null;
  }

  interface Index {
    name: string | null;
    unique: boolean;
    /** Index columns in index order. */
    columns: IndexColumn[];
    /** The WHERE predicate of a partial index. */
    predicate: string | null;
    /** The access method or index kind when one was named (e.g. "gin", "Hash", "FULLTEXT"). */
    method: string | null;
  }

  interface ForeignKey {
    name: string | null;
    /** Referencing columns, paired by position with references.columns. */
    columns: string[];
    references: {
      schema: string | null;
      table: string;
      /** null when the key names no columns, which means the referenced table's primary key. */
      columns: string[] | null;
    };
    onDelete: ReferentialAction | null;
    onUpdate: ReferentialAction | null;
  }

  interface Table {
    schema: string | null;
    name: string;
    columns: Column[];
    primaryKey: Key | null;
    uniques: Key[];
    checks: Check[];
    indexes: Index[];
    foreignKeys: ForeignKey[];
    /** Declarations kept as written because they could not be interpreted. */
    unparsed: string[];
  }

  /** A database dialect whose catalog the CLI can read. */
  type Dialect = "postgresql" | "mysql" | "sqlite";

  /** Catalog details that may be missing: the dialect can't report them, or the database user can't read them. */
  type CatalogSection =
    | "checks"
    | "generated"
    | "routines"
    | "routine-definitions"
    | "views"
    | "view-definitions"
    | "view-dependencies"
    | "view-settings"
    | "view-keys";

  interface Unavailable {
    section: CatalogSection;
    /** unsupported: the dialect has no such detail; inaccessible: reading it failed (often privileges). */
    kind: "unsupported" | "inaccessible";
    reason: string;
  }

  interface Parameter {
    name: string | null;
    type: string;
    mode: "IN" | "OUT" | "INOUT" | "VARIADIC" | "TABLE";
  }

  /** A stored function or procedure, identified by schema and signature (overloads differ by signature). */
  interface Routine {
    id: string;
    schema: string | null;
    name: string;
    kind: "function" | "procedure" | "aggregate" | "window";
    /** name(argument types), e.g. "double_amount(numeric)". */
    signature: string;
    parameters: Parameter[];
    returns: string | null;
    language: string | null;
    /** The stored definition; null when the catalog doesn't expose it to this user. */
    definition: string | null;
  }

  /** One output column of a view, in output order. */
  interface ViewColumn {
    name: string;
    /** The type the catalog reports; null when it reports none (SQLite expressions often have none). */
    type: string | null;
    /** null when the dialect doesn't derive it for views (PostgreSQL, SQLite). */
    nullable: boolean | null;
  }

  /** A relation a view's definition reads. */
  interface ViewDependency {
    schema: string | null;
    name: string;
    kind: "table" | "view" | "materialized-view" | "foreign-table" | "other";
  }

  /**
   * An installed ordinary view (materialized views aren't listed), identified by schema and name.
   * Catalogs declare no key for a view, so its rows have no identity (see the "view-keys" entry).
   */
  interface View {
    id: string;
    schema: string | null;
    name: string;
    columns: ViewColumn[];
    /**
     * The stored definition as the catalog keeps it: the SELECT (PostgreSQL, MySQL) or the whole
     * CREATE VIEW statement (SQLite). null when the catalog doesn't expose it to this user.
     */
    definition: string | null;
    /** The relations it reads; null when the catalog can't say (see unavailable). */
    dependsOn: ViewDependency[] | null;
    /** What it carries besides its definition, which changing it must keep; null when it couldn't be read. */
    settings: ViewSettings | null;
  }

  /** A trigger on a view, with its CREATE TRIGGER statement where the catalog keeps one (SQLite). */
  interface ViewTrigger {
    name: string;
    definition: string | null;
  }

  /**
   * What a view carries besides its definition. CREATE OR REPLACE VIEW resets some of it to the
   * defaults unless it is stated again, and dropping the view loses all of it.
   */
  interface ViewSettings {
    /** PostgreSQL view options (reloptions) as "name=value", such as security_barrier=true or check_option=local. */
    options: string[];
    /** MySQL: the account the view runs as with SQL SECURITY DEFINER, as "user@host". */
    definer: string | null;
    /** MySQL: SQL SECURITY, "DEFINER" or "INVOKER". */
    security: string | null;
    /** MySQL: "NONE", "LOCAL" or "CASCADED". */
    checkOption: string | null;
    /** MySQL: "UNDEFINED", "MERGE" or "TEMPTABLE"; null when SHOW CREATE VIEW couldn't be read. */
    algorithm: string | null;
    triggers: ViewTrigger[];
    /**
     * PostgreSQL: what survives replacing the view in place but not dropping and creating it again,
     * and can't be stated again from the catalog: "privileges granted on it", "rules", "comments",
     * "column defaults", "its owner (role)".
     */
    keptOnlyInPlace: string[];
  }

  /** The installed schema as one catalog read saw it. */
  interface Catalog {
    dialect: Dialect;
    tables: Table[];
    /** null when routines couldn't be read (see unavailable). */
    routines: Routine[] | null;
    /** null when views couldn't be read (see unavailable). */
    views: View[] | null;
    unavailable: Unavailable[];
    /**
     * PostgreSQL only: the panel connection's effective search path, in order. An unqualified table
     * name is the table in the first of these schemas that has one; tables elsewhere aren't the panel's.
     */
    searchPath?: string[];
  }

  /**
   * How the two sources agree on one object: match (both describe it, comparable details agree),
   * differs (both describe it, some details differ: see differences), declared-only / verified-only
   * (found in one source; matching is never guessed), unverified (no catalog snapshot to compare with).
   */
  type Provenance = "match" | "differs" | "declared-only" | "verified-only" | "unverified";

  interface Compared<T> {
    status: Provenance;
    declared: T | null;
    verified: T | null;
    /** The details that differ, e.g. "onDelete" or "nullable". */
    differences: string[];
  }

  interface TableMetadata {
    /** The panel model, or null for a table only the database has. */
    model: string | null;
    schema: string | null;
    name: string;
    status: Provenance;
    columns: Compared<Column>[];
    primaryKey: Compared<Key> | null;
    uniques: Compared<Key>[];
    checks: Compared<Check>[];
    indexes: Compared<Index>[];
    foreignKeys: Compared<ForeignKey>[];
    /** Declarations (or installed definitions) kept as written because they could not be interpreted. */
    unparsed: string[];
  }

  type Verification =
    /** verifiedAt: when a catalog read last confirmed exactly this content. */
    | { status: "verified"; verifiedAt: string; dialect: Dialect }
    | { status: "unverified"; reason: string };

  /** lib/parsed-schema.ts's schemaMetadata: declarations reconciled with one catalog read. */
  interface Snapshot {
    verification: Verification;
    tables: TableMetadata[];
    unavailable: Unavailable[];
  }

  /** lib/parsed-routines.ts (server-only), published together with the Snapshot. */
  type RoutineSnapshot =
    | { status: "verified"; verifiedAt: string; dialect: Dialect; routines: Routine[] | null; unavailable: Unavailable[] }
    | { status: "unavailable"; reason: string };

  /** lib/parsed-views.ts (server-only), published together with the Snapshot. */
  type ViewSnapshot =
    | { status: "verified"; verifiedAt: string; dialect: Dialect; views: View[] | null; unavailable: Unavailable[] }
    | { status: "unavailable"; reason: string };
}

/** PrismaSchema — `lib/schema-parser` (raw Prisma file AST) */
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
    /** Set when the field has a trailing `// @enum A | B | C` comment (pseudo-enum convention for
     *  providers with no native `enum`, e.g. SQLite) — see `lib/schema-parser.ts`. */
    pseudoEnumValues?: string[];
    rawLine: string;
  }

  interface PrismaModel {
    name: string;
    fields: PrismaField[];
    mapName?: string;
    indexes: string[];
    /** The table the model maps to, as the schema declares it. Missing in snapshots written
     *  before declarations were recorded. */
    table?: SchemaMetadata.Table;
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

  /** A relation with the foreign key behind it, as declared and as verified in the database. */
  interface RelationMetadata extends Relation {
    /** The constraint's columns: each referencing column (on 'from') and the column it references (on 'to'), in key order. */
    columnPairs: { from: string; to: string }[];
    /** null when no foreign key in either source has the relation's columns. */
    foreignKey: SchemaMetadata.Compared<SchemaMetadata.ForeignKey> | null;
  }

  /** A foreign key the database has but the schema doesn't declare as a relation. */
  interface DatabaseOnlyForeignKey {
    /** The table's schema: same-named tables in different schemas are different tables. */
    schema: string | null;
    table: string;
    model: string | null;
    foreignKey: SchemaMetadata.Compared<SchemaMetadata.ForeignKey>;
  }

  interface RelationsData {
    relations: RelationMetadata[];
    databaseOnly: DatabaseOnlyForeignKey[];
    verification: SchemaMetadata.Verification;
  }
}

/** SchemaDiagram — the Models diagram's cards and edges (lib/schema-diagram.ts). */
declare namespace SchemaDiagram {
  /** verified: the last catalog read confirmed the key; unverified: only the schema declares it (or no key was found). */
  type Provenance = "verified" | "unverified";

  interface Column {
    /** The database column (the field name when the snapshot has no table for the model). */
    name: string;
    type: string | null;
    nullable: boolean | null;
    primaryKey: boolean;
    foreignKey: boolean;
  }

  /** A model, or a table only the database has, with every column in table order. */
  interface Card {
    /** "model:<Model>" or "table:<schema>.<table>". */
    id: string;
    /** The panel model, or null for a table only the database has. */
    model: string | null;
    /** The database table, or null when the snapshot has no table for the model. */
    table: string | null;
    /** The table's schema, when the metadata names one. */
    schema: string | null;
    /** The model, or the table (schema-qualified when another table has the same name). */
    title: string;
    /** The table's provenance; null when the snapshot has no table for the model. */
    status: SchemaMetadata.Provenance | null;
    columns: Column[];
  }

  /** One relationship: a relation, or a foreign key only the database has. */
  interface Edge {
    id: string;
    /** The referencing card. */
    source: string;
    /** The referenced card. */
    target: string;
    /** Referencing (source) and referenced (target) columns in key order; [] when only the tables are known. */
    pairs: { from: string; to: string }[];
    /** columns: every pair is known and on both cards; tables: the column mapping is unavailable. */
    precision: "columns" | "tables";
    provenance: Provenance;
    /** The foreign key's provenance; null when no key in either source backs the relation. */
    status: SchemaMetadata.Provenance | null;
    /** Details of the key the database has differently from the schema. */
    differences: string[];
    /** The constraint name, when known. */
    name: string | null;
    /** "Model.field" for a relation; "table (columns)" for a key only the database has. */
    label: string;
    /** The relation's cardinality; null for a key only the database has. */
    type: Relations.Relation["type"] | null;
  }

  interface Diagram {
    cards: Card[];
    edges: Edge[];
  }
}

/** Functions & Procedures: the routines the last catalog read listed (lib/parsed-routines.ts). */
declare namespace Routines {
  /** A routine as the list shows it: everything but its definition, which only the detail serves. */
  type Summary = Omit<SchemaMetadata.Routine, "definition"> & { hasDefinition: boolean };

  type ListData =
    | {
        status: "verified";
        verifiedAt: string;
        dialect: SchemaMetadata.Dialect;
        /** null when this database has no routines to list (e.g. SQLite). */
        routines: Summary[] | null;
        unavailable: SchemaMetadata.Unavailable[];
      }
    | { status: "unavailable"; reason: string };

  interface Detail {
    routine: SchemaMetadata.Routine;
    verifiedAt: string;
    dialect: SchemaMetadata.Dialect;
    /** Why the definition is missing, when the catalog couldn't give it. */
    definitionUnavailable: SchemaMetadata.Unavailable | null;
  }
}

/** Database Views: read-only pages over the views the last catalog read verified (lib/parsed-views.ts). */
declare namespace Views {
  /** How a column is filtered and sorted (lib/crud/resolve-filters.ts's FieldKind); null when it can't be. */
  type ColumnKind = "string" | "number" | "boolean" | "datetime" | "enum";

  interface Column {
    name: string;
    /** The type the catalog reported. */
    type: string | null;
    kind: ColumnKind | null;
  }

  /** What a page is sent about a view: never its definition or dependencies. */
  interface Summary {
    id: string;
    schema: string | null;
    name: string;
    columns: Column[];
  }

  type ListData =
    | {
        status: "verified";
        verifiedAt: string;
        dialect: SchemaMetadata.Dialect;
        /** The views whose pages are shown; null when the views couldn't be read (see unavailable). */
        views: Summary[] | null;
        unavailable: SchemaMetadata.Unavailable[];
        /** Whether this panel may remove and restore pages (started with next dev). */
        manageable: boolean;
        /** The removed pages, to restore them: only sent to a local panel. view is null when no installed view has the id. */
        removed: { id: string; view: Summary | null }[];
        /** Why acaraje.views.json can't be used (every page is then hidden), or null. */
        exposureProblem: string | null;
      }
    | { status: "unavailable"; reason: string };

  /** The order a page's rows were read in (views have no key: see lib/views/filters.ts). */
  interface Ordering {
    /** Every column the rows are ordered by, the requested sort first. */
    columns: string[];
    /** Whether every column could be sorted, so only rows equal in every column share a position. */
    complete: boolean;
  }

  interface RowsRequest {
    page?: number | string;
    pageSize?: number | string;
    search?: string;
    /** A filter tree (Crud.FilterGroup) or a flat array of conditions. */
    filters?: unknown;
    sortField?: string;
    sortOrder?: string;
  }

  /** What the page asks for; the hooks turn it into a RowsRequest. */
  interface RowsParams {
    page: number;
    pageSize: number;
    search: string;
    filters: Crud.FilterGroup | null;
    sortField: string;
    sortOrder: Crud.SortOrder;
  }

  interface RowsData {
    view: Summary;
    /** Rows by column name; a view row has no id. */
    records: Record<string, unknown>[];
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    ordering: Ordering;
    verifiedAt: string;
  }

  /**
   * Why a read failed. drift: the database no longer has the view or its verified columns, so the
   * panel must synchronize; connection: the database didn't answer; query: anything else.
   */
  interface Failure {
    kind: "drift" | "connection" | "query";
    message: string;
    synchronize: boolean;
  }

  /** Where a proposal applies, without credentials: host, port and database, or the SQLite file. */
  interface ProposalTarget {
    dialect: SchemaMetadata.Dialect;
    database: string;
  }

  interface ProposalViewName {
    schema: string | null;
    name: string;
  }

  /** What a view change does to its output columns, as far as the SQL tells before it runs. */
  interface ProposalColumns {
    /** The installed columns and their types; null for a new view. */
    installed: { name: string; type: string | null }[] | null;
    /** The columns the proposed SQL names; null when dropped, or when the SQL can't tell (see undetermined). */
    proposed: string[] | null;
    added: string[];
    removed: string[];
    /** Why the proposed columns can't be read from the SQL, or null. */
    undetermined: string | null;
  }

  /** An installed view that reads the changed one: from the catalog's dependencies, or found by name in its definition. */
  interface ProposalDependent {
    schema: string | null;
    name: string;
    found: "catalog" | "definition";
  }

  /** A reviewed change to one view, as the panel writes it to .acaraje/view-proposals/<id>.json. */
  interface Proposal {
    format: 1;
    /** The first 16 hex digits of the SHA-256 of the rest of the proposal, as canonical JSON. */
    id: string;
    kind: "view";
    project: string;
    target: ProposalTarget;
    operation: "create" | "edit" | "drop";
    view: ProposalViewName;
    /** The installed view the proposal was reviewed against; null for a new view. */
    installed: {
      verifiedAt: string;
      definition: string;
      columns: { name: string; type: string | null }[];
      /** Its settings when reviewed; null when they couldn't be read (an edit is then refused). */
      settings: SchemaMetadata.ViewSettings | null;
    } | null;
    /**
     * The view as the change creates it; null when it is dropped. settings: what an edit leaves it
     * with (the installed settings, kept), which the CLI confirms; null for a new view.
     */
    proposed: { definition: string; settings: SchemaMetadata.ViewSettings | null } | null;
    columns: ProposalColumns;
    dependents: ProposalDependent[];
    /** The statements the change runs, in order. */
    statements: string[];
    notes: string[];
  }

  type ProposalInput =
    | { operation: "create"; sql: string }
    | { operation: "edit"; id: string; sql: string }
    | { operation: "drop"; id: string };

  interface ProposalReview {
    proposal: Proposal;
    /** Set once the proposal was saved for the CLI. */
    saved: { file: string; command: string } | null;
  }

  /** What the local manager starts an edit from: the installed definition as one CREATE VIEW statement. */
  interface Definition {
    id: string;
    schema: string | null;
    name: string;
    sql: string;
    dependents: ProposalDependent[];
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
    /** Required iff op !== "count"; numeric field on `model`. */
    field?: string;
    filter?: EqualsFilter;
  }

  interface PieMetric {
    chartType: "pie";
    model: string;
    /** Enum-typed field on `model` (e.g. `role`). */
    field: string;
  }

  interface LineMetric {
    chartType: "line";
    model: string;
    /** DateTime field on `model`. */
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
    /** X bucket field — enum-typed field on `model`. */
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
    /** Dot path on `@faker-js/faker`, e.g. `internet.email`. */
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
    /** 0–1 chance of true when `value` is not set. */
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

  interface FilterCondition {
    field: string;
    operator: FilterOperator;
    /** Always a string on the wire; parsed server-side per the field's kind. */
    value: string;
  }

  type SortOrder = "asc" | "desc";
}

/** Ui — shared primitives */
declare namespace Ui {
  type ButtonProps = import("react").ComponentPropsWithoutRef<"button"> & {
    asChild?: boolean;
    variant?: "default" | "destructive" | "outline" | "secondary" | "ghost" | "link";
    size?: "default" | "sm" | "lg" | "icon" | "icon-sm";
  };
}
