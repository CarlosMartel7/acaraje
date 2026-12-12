import { code } from "ts-poet";

export default function writeTriggerTypes() {
  return code`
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
     * \`verified\` is false when the triggers record no checksum, so their settings couldn't be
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
`;
}
