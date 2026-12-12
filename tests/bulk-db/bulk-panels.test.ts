/**
 * Bulk Update end to end in generated panels, on real databases: PostgreSQL, MySQL and SQLite, each
 * with Prisma and pure SQL (Kysely), each through REST and tRPC. Opt-in like tests/audit-db (Docker,
 * and the Prisma CLI and client generated panels use, from the network):
 *
 *   npm run test:bulk-db
 *
 * The panel's own handlers run against its database (tests/bulk-db/bulk-rig.ts): a filtered update
 * across many pages with a trigger rewriting the stored values, a batch the database refuses or
 * silently skips partway (rolled back), an update that stores the value the row already held, a paused attempt (unique values, concurrent edits) fixed with a record's own value,
 * Leave unchanged and an exclusion, the project's own update rules, midnight reconfirmation,
 * signed-out requests, and, on MySQL, a table that can't roll back.
 *
 * The proxy check below (every Bulk Update request needs a session) runs in every test run.
 */
import fs from "fs";
import os from "os";
import path from "path";

import writeProxy from "../../templates/config/proxy";
import { ApiLayer } from "../../src/shared/api-layer";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";
import { cleanupProjects } from "../helpers/generated-project";
import { ok } from "../audit-db/panel-rig";
import { DIALECTS, stopDatabases } from "../audit-db/databases";
import { KEEP_SQL, NORMALIZE_TRIGGER, Orm, REFUSE_SQL, SKIP_SQL, openBulkRig, q, run } from "./bulk-rig";

const ENABLED = process.env.npm_lifecycle_event === "test:bulk-db" || process.env.ACARAJE_BULK_DB === "1";
const suite = ENABLED ? describe : describe.skip;

jest.setTimeout(10 * 60 * 1000);

afterAll(() => {
  stopDatabases();
  cleanupProjects();
});

describe("every Bulk Update request needs a session", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-bulk-proxy-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "proxy.ts"), writeProxy("Acaraje").toString());
  const { proxy, config } = loadGeneratedModule(dir, "proxy.ts", {
    "next/server": { NextResponse: { ...nextServerStub.NextResponse, next: () => ({ status: 200, passed: true }), redirect: (url: URL) => ({ status: 307 }) } },
    "@/lib/auth/session-token": { SESSION_COOKIE: "session", verifySessionToken: async (token?: string) => (token === "valid" ? { sub: "admin" } : null) },
    "@/lib/auth/config": { tryGetAuthSecret: () => "secret" },
  });
  const request = (pathname: string, token?: string) => ({ nextUrl: { pathname }, url: `http://localhost${pathname}`, cookies: { get: () => (token ? { value: token } : undefined) } });

  test("REST's PATCH and tRPC's bulk procedures are refused without a valid session", async () => {
    expect(config.matcher).toContain("/api/:path*");
    for (const pathname of ["/api/crud/Employee", "/api/trpc/crud.bulkPreview", "/api/trpc/crud.bulkUpdate"]) {
      expect(await proxy(request(pathname))).toEqual({ status: 401, body: { error: "Unauthorized" } });
      expect(await proxy(request(pathname, "forged"))).toEqual({ status: 401, body: { error: "Unauthorized" } });
      expect(await proxy(request(pathname, "valid"))).toEqual({ status: 200, passed: true });
    }
  });
});

const salaryIs = (value: string) => ({ type: "group", combinator: "and", children: [{ field: "salary", operator: "equals", value }] });
const reviewedOf = (review: any) => ({
  ids: review.ids,
  ...(review.today ? { today: review.today } : {}),
  current: Object.fromEntries(review.rows.map((row: any) => [row.id, row.current])),
});

suite("Bulk Update in generated panels on real databases", () => {
  describe.each(DIALECTS)("%s", (dialect) => {
    describe.each([
      ["prisma", "rest"],
      ["prisma", "trpc"],
      ["pure-sql", "rest"],
      ["pure-sql", "trpc"],
    ] as [Orm, ApiLayer][])("%s + %s", (orm, api) => {
      test("reviews, writes atomically, pauses on conflicts, retries, and reports stored values", async () => {
        const rig = await openBulkRig(dialect, orm, api);
        const { database, panel } = rig;
        const t = q(dialect, "Employee");
        const c = (name: string) => q(dialect, name);
        const call = (intent: "preview" | "commit", request: Record<string, unknown>) => panel.bulk(intent, { timeZone: "UTC", ...request });
        const preview = async (request: Record<string, unknown>) => {
          const body = ok(await call("preview", request));
          expect(body.status).toBe("ready");
          return body.review;
        };
        const commit = async (request: Record<string, unknown>, review: any, reviewed: unknown = reviewedOf(review)) =>
          ok(await call("commit", { ...request, reviewed }));
        const employees = async () =>
          (await database.query(`SELECT * FROM ${t} ORDER BY ${c("id")}`)).map((row) => ({
            id: Number(row.id),
            name: row.name,
            email: row.email,
            nickname: row.nickname ?? null,
            salary: Number(row.salary),
          }));
        const column = async (name: "name" | "email" | "nickname" | "salary", ids: number[]) =>
          (await employees()).filter((row) => ids.includes(row.id)).map((row) => row[name]);

        try {
          // 30 employees: 25 earn 1000, 5 earn 2000.
          const numbers = Array.from({ length: 30 }, (_, i) => i + 1);
          await database.query(
            `INSERT INTO ${t} (${c("name")}, ${c("email")}, ${c("salary")}) VALUES ${numbers.map(() => "(?, ?, ?)").join(", ")}`,
            numbers.flatMap((n) => [`Employee ${n}`, `e${n}@x.io`, n <= 25 ? 1000 : 2000]),
          );

          // Signed out: tRPC's procedures refuse (REST's route is behind the proxy, checked above).
          if (api === "trpc") {
            panel.session.signedIn = false;
            expect((await call("preview", { target: { mode: "selected", ids: ["1"] }, changes: [] })).status).toBe(401);
            panel.session.signedIn = true;
          }

          // A filter matching 25 records, many list pages, reviewed and written in full. The trigger
          // upper-cases the nicknames, which the result shows next to the submitted value.
          const team = { target: { mode: "filter", filters: salaryIs("1000") }, changes: [{ field: "nickname", action: "set", value: "team" }] };
          const teamReview = await preview(team);
          expect(teamReview.counts).toEqual({ target: 25, change: 25, match: 0, excluded: 0 });
          const teamDone = await commit(team, teamReview);
          expect(teamDone).toMatchObject({ status: "updated", counts: { updated: 25, match: 0 }, triggers: [NORMALIZE_TRIGGER] });
          expect(teamDone.stored).toHaveLength(25);
          expect(teamDone.stored[0]).toEqual({ id: "1", fields: [{ field: "nickname", submitted: "team", stored: "TEAM" }] });
          expect((await employees()).map((row) => row.nickname)).toEqual([...Array(25).fill("TEAM"), ...Array(5).fill(null)]);

          // The database refuses the second record of a batch: the first one's write is rolled back.
          await run(database, REFUSE_SQL[dialect].create);
          const rename = {
            target: { mode: "selected", ids: ["26", "27"] },
            changes: [{ field: "name", action: "set", value: "Renamed" }],
            overrides: { "27": [{ field: "name", action: "set", value: "boom" }] },
          };
          const refused = await commit(rename, await preview(rename));
          expect(["failed", "conflict"]).toContain(refused.status);
          expect(await column("name", [26, 27])).toEqual(["Employee 26", "Employee 27"]);
          await run(database, REFUSE_SQL[dialect].drop);

          // A trigger silently skips the second record's update: the batch is rolled back and
          // pauses on that record instead of reporting it updated (PR #37 audit, finding 1).
          const skip = SKIP_SQL[dialect];
          if (skip) {
            await run(database, skip.create);
            const frozen = { ...rename, overrides: { "27": [{ field: "name", action: "set", value: "frozen" }] } };
            const skipped = await commit(frozen, await preview(frozen));
            expect(skipped.status).toBe("conflict");
            expect(skipped.conflicts.map((conflict: any) => [conflict.id, conflict.reason])).toEqual([["27", "skipped"]]);
            expect(await column("name", [26, 27])).toEqual(["Employee 26", "Employee 27"]);
            await run(database, skip.drop);
          }

          // The control: an update that runs but stores the value the row already held still
          // counts as written, and the result shows the stored value.
          await run(database, KEEP_SQL[dialect].create);
          const keep = { target: { mode: "selected", ids: ["26"] }, changes: [{ field: "name", action: "set", value: "kept" }] };
          const kept = await commit(keep, await preview(keep));
          expect(kept).toMatchObject({ status: "updated", updated: ["26"], stored: [{ id: "26", fields: [{ field: "name", submitted: "kept", stored: "Employee 26" }] }] });
          await run(database, KEEP_SQL[dialect].drop);

          // Two records would get the same unique email: the attempt pauses and writes nothing, and
          // one record's own value fixes it.
          const email = { target: { mode: "selected", ids: ["26", "27"] }, changes: [{ field: "email", action: "set", value: "team@x.io" }] };
          const collided = await commit(email, await preview(email));
          expect(collided.status).toBe("conflict");
          expect(collided.conflicts.map((conflict: any) => [conflict.id, conflict.reason])).toEqual([
            ["26", "collision"],
            ["27", "collision"],
          ]);
          expect(await column("email", [26, 27])).toEqual(["e26@x.io", "e27@x.io"]);
          const fixed = { ...email, overrides: { "27": [{ field: "email", action: "set", value: "team-27@x.io" }] } };
          expect(await commit(fixed, await preview(fixed))).toMatchObject({ status: "updated", updated: ["26", "27"] });
          expect(await column("email", [26, 27])).toEqual(["team@x.io", "team-27@x.io"]);

          // Records edited after the review pause the attempt; nothing is written. The retry leaves
          // one record's salary unchanged and excludes the other.
          const raise = { target: { mode: "selected", ids: ["28", "29", "30"] }, changes: [{ field: "salary", action: "set", value: 2500 }] };
          const raiseReview = await preview(raise);
          await database.query(`UPDATE ${t} SET ${c("salary")} = 2222 WHERE ${c("id")} = 29`);
          await database.query(`UPDATE ${t} SET ${c("salary")} = 2333 WHERE ${c("id")} = 30`);
          const paused = await commit(raise, raiseReview);
          expect(paused.status).toBe("conflict");
          expect(paused.conflicts.map((conflict: any) => [conflict.id, conflict.reason])).toEqual([
            ["29", "changed"],
            ["30", "changed"],
          ]);
          expect(await column("salary", [28, 29, 30])).toEqual([2000, 2222, 2333]);
          const retry = { ...raise, target: { mode: "selected", ids: ["28", "29"] }, overrides: { "29": [{ field: "salary", action: "keep" }] } };
          expect(await commit(retry, await preview(retry))).toMatchObject({ status: "updated", updated: ["28"], matching: ["29"] });
          expect(await column("salary", [28, 29, 30])).toEqual([2500, 2222, 2333]);

          // The project's own rule (BULK_RULES) refuses large raises, for every record, inside the attempt.
          const large = { target: { mode: "selected", ids: ["1", "2"] }, changes: [{ field: "salary", action: "set", value: 9500 }] };
          const rejected = await commit(large, await preview(large));
          expect(rejected.status).toBe("conflict");
          expect(rejected.conflicts).toEqual([
            { id: "1", reason: "rejected", message: "Salaries above 9000 need approval" },
            { id: "2", reason: "rejected", message: "Salaries above 9000 need approval" },
          ]);
          expect(await column("salary", [1, 2])).toEqual([1000, 1000]);

          // Midnight passed between the review and the confirmation: the update asks again.
          if (rig.hasDate) {
            const stamp = { target: { mode: "selected", ids: ["1", "2"] }, changes: [{ field: "reviewedOn", action: "today" }] };
            const stampReview = await preview(stamp);
            expect(stampReview.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
            const rolled = await commit(stamp, stampReview, { ...reviewedOf(stampReview), today: "2000-01-01" });
            expect(rolled).toEqual({ status: "date-changed", reviewed: "2000-01-01", today: stampReview.today });
            const stamped = await commit(stamp, stampReview);
            expect(stamped).toMatchObject({ status: "updated", counts: { updated: 2, match: 0 } });
            // Stored as submitted, so no difference is reported, and a new review finds them matching.
            expect(stamped).not.toHaveProperty("stored");
            expect((await preview(stamp)).counts).toMatchObject({ change: 0, match: 2 });
          }

          // A MySQL table that can't roll back makes Bulk Update unavailable.
          if (dialect === "mysql") {
            await database.exec("ALTER TABLE `Employee` ENGINE=MyISAM");
            const nick = { target: { mode: "selected", ids: ["1"] }, changes: [{ field: "nickname", action: "clear" }] };
            const unavailable = await commit(nick, await preview(nick));
            expect(unavailable.status).toBe("unavailable");
            expect(unavailable.reason).toContain("MyISAM");
            expect(await column("nickname", [1])).toEqual(["TEAM"]);
          }
        } finally {
          await rig.close();
        }
      });
    });
  });
});
