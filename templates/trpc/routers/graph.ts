import { code, imp } from "ts-poet";

const router = imp("router@@/server/trpc/init");
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init");
const TRPCError = imp("TRPCError@@trpc/server");
const readGraph = imp("readGraph@@/lib/graph/read");
const graphConnection = imp("graphConnection@@/lib/graph/contract");
const connectGraph = imp("connectGraph@@/lib/graph/read");
const graphRequest = imp("graphRequest@@/lib/graph/contract");
const GraphRequestError = imp("GraphRequestError@@/lib/graph/contract");

export default function writeGraphRouter() {
  return code`
export const graphRouter = ${router}({
  connect: ${protectedProcedure}.input(${graphConnection}).mutation(async ({ input }) => {
    try {
      return await ${connectGraph}(input);
    } catch (error) {
      if (error instanceof ${GraphRequestError}) throw new ${TRPCError}({
        code: error.status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message: error.message,
      });
      throw new ${TRPCError}({ code: "INTERNAL_SERVER_ERROR", message: "Could not save the link." });
    }
  }),
  read: ${protectedProcedure}.input(${graphRequest}).query(async ({ input }) => {
    try {
      return await ${readGraph}(input);
    } catch (error) {
      if (error instanceof ${GraphRequestError}) throw new ${TRPCError}({
        code: error.status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message: error.message,
      });
      throw new ${TRPCError}({ code: "INTERNAL_SERVER_ERROR", message: "The graph could not be loaded. Check the database and verify the graph configuration." });
    }
  }),
});
`;
}
