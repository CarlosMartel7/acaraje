import { code, imp } from "ts-poet";

const ToastOutcome = imp("t:ToastOutcome@@/lib/notify")

// The toast a finished CRUD delete settles to, from what the API confirmed. Pure, so the copy can
// be tested without rendering the list.
export const writeDeleteOutcome = () => code`
const records = (n: number) => \`\${n.toLocaleString()} \${n === 1 ? "record" : "records"}\`;

/**
 * \`requested\` is how many ids were sent (null for delete all); \`result\` is the API's response.
 * Bulk deletes report only the count the API confirms; fewer than requested means the rest no
 * longer existed.
 */
export function deleteOutcome(requested: number | null, result: unknown): ${ToastOutcome} {
  if (requested === 1) return "Record deleted";
  const deleted = (result as { deleted?: unknown } | undefined)?.deleted;
  // No confirmed count (a customized or older endpoint): acknowledge completion without guessing
  // one from the selection.
  if (typeof deleted !== "number") return "Delete finished";
  if (requested !== null && deleted < requested) {
    const missing = requested - deleted;
    return {
      kind: "alert",
      title: \`Deleted \${deleted.toLocaleString()} of \${records(requested)}\`,
      description: \`\${missing === 1 ? "The other one" : \`The other \${missing.toLocaleString()}\`} no longer existed.\`,
    };
  }
  return \`\${records(deleted)} deleted\`;
}
`;

export default writeDeleteOutcome;
