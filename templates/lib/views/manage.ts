import { code, imp } from "ts-poet";

const setViewExposed = imp("setViewExposed@@/lib/views/exposure");
const viewInstalled = imp("viewInstalled@@/lib/views/catalog");

/**
 * lib/views/manage.ts: what the local manager may change about a view's panel page, for the REST
 * route and the tRPC router alike. Removing needs a view the last catalog read verified; restoring
 * accepts any removed id, so the id of a view dropped since can be cleared too.
 */
export const writeViewManage = () => code`
export function changeViewExposure(
  id: string,
  exposed: boolean,
): { ok: true; removed: string[] } | { ok: false; status: 403 | 404 | 500; error: string } {
  if (!exposed && !${viewInstalled}(id)) return { ok: false, status: 404, error: "View not found" };
  return ${setViewExposed}(id, exposed);
}
`;

export default writeViewManage;
