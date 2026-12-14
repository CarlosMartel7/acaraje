import { code, imp } from "ts-poet";

const router = imp("router@@/server/trpc/init");
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init");
const internalError = imp("internalError@@/server/trpc/init");
const readStats = imp("readStats@@/lib/stats");

export default function writeStatsRouter() {
  return code`
export const statsRouter = ${router}({
  get: ${protectedProcedure}.query(async () => {
    try {
      return await ${readStats}();
    } catch (err) {
      ${internalError}(err, "Failed to fetch stats");
    }
  }),
});
`;
}
