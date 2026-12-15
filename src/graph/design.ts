import { z } from "zod";

const name = z.string().trim().min(1).max(128);
const fields = z.array(name).max(12).default([]);
export const graphLimits = { initialNodes: 50, nodes: 200, edges: 500, depth: 5, search: 20, groups: 50 };

const budgets = z.strictObject({
  initialNodes: z.number().int().min(1).max(graphLimits.initialNodes).default(graphLimits.initialNodes),
  nodes: z.number().int().min(1).max(graphLimits.nodes).default(graphLimits.nodes),
  edges: z.number().int().min(1).max(graphLimits.edges).default(graphLimits.edges),
  depth: z.number().int().min(1).max(graphLimits.depth).default(graphLimits.depth),
  search: z.number().int().min(1).max(graphLimits.search).default(graphLimits.search),
  groups: z.number().int().min(1).max(graphLimits.groups).default(graphLimits.groups),
}).refine((value) => value.initialNodes <= value.nodes, "initialNodes must be at most nodes");

const graph = z.strictObject({
  id: z.string().max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "use lowercase letters, digits and hyphens"),
  label: name,
  model: name,
  node: z.strictObject({ titleField: name, detailFields: fields }),
  dial: z.discriminatedUnion("enabled", [
    z.strictObject({ enabled: z.literal(false) }),
    z.strictObject({
      enabled: z.literal(true),
      categoryField: name,
      levelField: name,
      sectors: z.array(z.strictObject({
        value: name,
        color: z.string().regex(/^#[0-9a-f]{6}$/i, "use a #RRGGBB color").optional(),
      })).max(200).default([]).refine(
        sectors => new Set(sectors.map(s => s.value)).size === sectors.length,
        "sector values must be unique",
      ),
    }),
  ]).optional(),
  layout: z.strictObject({ columnField: name }).optional(),
  group: z.strictObject({ relation: name, labelField: name }).optional(),
  edges: z.array(z.strictObject({
    relation: name,
    incomingLabel: name,
    outgoingLabel: name,
    direction: z.enum(["outgoing", "incoming"]).default("outgoing"),
  })).min(1).max(8),
  limits: budgets.prefault({}),
});

export const graphSection = z.strictObject({
  config: z.strictObject({ graphs: z.array(graph).max(20) }),
});

export type GraphInput = z.output<typeof graph>;
