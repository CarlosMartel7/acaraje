import { code, imp } from "ts-poet";

const parsedTriggers = imp("parsedTriggers@@/lib/parsed-triggers");

// Written to lib/triggers/read.ts: what the Triggers and Audit Triggers pages read from
// lib/parsed-triggers.ts, on the server only. The list leaves every SQL definition out; a definition
// is sent only for the one trigger the detail view asks for, to a signed-in administrator.
const writeTriggerRead = () => code`
export const TRIGGER_SCOPES = ["general", "audit"] as const;

export function isTriggerScope(value: unknown): value is Triggers.Scope {
  return (TRIGGER_SCOPES as readonly unknown[]).includes(value);
}

/** Trigger changes are prepared only by a server started with next dev, never by a deployed panel. */
export function triggerChangesAllowed(): boolean {
  return process.env.NODE_ENV === "development" && (process.env.ACARAJE_DEV_TOOLS ?? "true") === "true";
}

/** Managed audit triggers are recognised by their ownership marker, never by their name. */
export function isAuditTrigger(trigger: Triggers.InstalledTrigger): boolean {
  return trigger.ownership.managed && trigger.ownership.kind === "audit";
}

function inScope(trigger: Triggers.InstalledTrigger, scope: Triggers.Scope): boolean {
  return scope === "audit" ? isAuditTrigger(trigger) : !isAuditTrigger(trigger);
}

function summary({ definition, function: fn, ...trigger }: Triggers.InstalledTrigger): Triggers.TriggerSummary {
  return { ...trigger, hasDefinition: definition !== null, functionName: fn?.name ?? null };
}

export function triggerList(scope: Triggers.Scope, state: Triggers.ParsedTriggers = ${parsedTriggers}): Triggers.TriggerList {
  if (state.status !== "verified") return { status: "unavailable", reason: state.reason };
  const { catalog } = state;
  return {
    status: "verified",
    inspectedAt: state.inspectedAt,
    dialect: catalog.dialect,
    capabilities: catalog.capabilities,
    unidentified: catalog.unidentified,
    triggers: catalog.triggers.filter((trigger) => inScope(trigger, scope)).map(summary),
    changesAllowed: triggerChangesAllowed(),
  };
}

/** One installed trigger with its definition, or null when the last verified catalog doesn't have it. */
export function triggerDetail(id: string, state: Triggers.ParsedTriggers = ${parsedTriggers}): Triggers.InstalledTrigger | null {
  if (state.status !== "verified") return null;
  return state.catalog.triggers.find((trigger) => trigger.id === id) ?? null;
}
`;

export default writeTriggerRead;
