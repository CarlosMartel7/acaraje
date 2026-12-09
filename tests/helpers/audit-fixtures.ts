// Representative AuditLogs events, as triggers record them: one per operation in both capture
// modes, plus a grouped bulk event. Values keep the distinctions the contract makes: a column with
// null was captured as null, a column that is absent wasn't captured, and a null actor is unknown.

export type AuditRow = {
  tableName: string;
  operation: string;
  action: string | null;
  actor: string | null;
  source: string | null;
  captureMode: string;
  affectedCount: number;
  payload: Record<string, unknown>;
};

export const DETAILED_INSERT: AuditRow = {
  tableName: "Product",
  operation: "INSERT",
  action: "Create",
  actor: "admin",
  source: "panel",
  captureMode: "Detailed",
  affectedCount: 1,
  // description was captured as null; price wasn't monitored.
  payload: { version: 1, fields: ["name", "description"], records: [{ key: { id: "7" }, after: { name: "Lamp", description: null } }] },
};

export const DETAILED_UPDATE: AuditRow = {
  tableName: "Product",
  operation: "UPDATE",
  action: null,
  actor: null,
  source: null,
  captureMode: "Detailed",
  affectedCount: 1,
  payload: {
    version: 1,
    fields: ["status"],
    records: [{ key: { id: "7" }, before: { status: "DRAFT" }, after: { status: "PUBLISHED" } }],
  },
};

// Only unmonitored columns changed: recorded, with no values.
export const METADATA_ONLY_UPDATE: AuditRow = {
  ...DETAILED_UPDATE,
  payload: { version: 1, fields: [], records: [{ key: { id: "7" }, before: {}, after: {} }] },
};

export const DETAILED_DELETE: AuditRow = {
  tableName: "Product",
  operation: "DELETE",
  action: "Delete",
  actor: "admin",
  source: "panel",
  captureMode: "Detailed",
  affectedCount: 1,
  payload: { version: 1, fields: ["name", "status"], records: [{ key: { id: "7" }, before: { name: "Lamp", status: "PUBLISHED" } }] },
};

export const SUMMARY_WITH_KEYS: AuditRow = {
  tableName: "User",
  operation: "UPDATE",
  action: "Update",
  actor: "admin",
  source: "panel",
  captureMode: "Summary",
  affectedCount: 2,
  payload: { version: 1, fields: ["status", "role"], records: [{ key: { id: "u1" } }, { key: { id: "u2" } }] },
};

export const SUMMARY_WITHOUT_KEYS: AuditRow = {
  ...SUMMARY_WITH_KEYS,
  affectedCount: 500,
  payload: { version: 1, fields: ["status", "role"] },
};

// One event for a panel bulk delete of 300 records, with a composite-free text key per record.
export const BULK_DELETE: AuditRow = {
  tableName: "OrderItem",
  operation: "DELETE",
  action: "Delete",
  actor: "root@example.com (u-1)",
  source: "panel",
  captureMode: "Detailed",
  affectedCount: 300,
  payload: {
    version: 1,
    fields: ["quantity"],
    records: Array.from({ length: 300 }, (_, i) => ({ key: { id: String(i + 1) }, before: { quantity: i % 5 } })),
  },
};

export const REPRESENTATIVE_EVENTS: [string, AuditRow][] = [
  ["a Detailed insert", DETAILED_INSERT],
  ["a Detailed update from outside the panel", DETAILED_UPDATE],
  ["an update of unmonitored columns", METADATA_ONLY_UPDATE],
  ["a Detailed delete", DETAILED_DELETE],
  ["a Summary update with keys", SUMMARY_WITH_KEYS],
  ["a Summary update without keys", SUMMARY_WITHOUT_KEYS],
  ["a bulk delete", BULK_DELETE],
];
