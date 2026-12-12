import { code, imp } from "ts-poet";

const acarajePath = imp("acarajePath@@/lib/acaraje-routes");

/**
 * lib/views/paths.ts: the URL of a view's page. A view id holds "/" (schema/name, each URI-encoded),
 * so it is encoded once more as the page's [id] segment; whether the router hands that segment back
 * decoded or not, viewFromParam finds the view it names among the listed ones.
 */
export const writeViewPaths = () => code`
export function viewHref(id: string): string {
  return ${acarajePath}("/views/" + encodeURIComponent(id));
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The listed view an [id] segment names, or null. */
export function viewFromParam<T extends { id: string }>(segment: string, views: T[]): T | null {
  for (const candidate of [segment, decoded(segment), decoded(decoded(segment))]) {
    const view = views.find((entry) => entry.id === candidate);
    if (view) return view;
  }
  return null;
}

/** How a view is named on screen: schema-qualified when it has a schema. */
export function viewLabel(view: { schema: string | null; name: string }): string {
  return view.schema === null ? view.name : view.schema + "." + view.name;
}
`;

export default writeViewPaths;
