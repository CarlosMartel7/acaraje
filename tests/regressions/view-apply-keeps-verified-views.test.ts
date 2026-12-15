/**
 * A change that ran must not replace the last verified views with an incomplete read (PR #38 audit,
 * finding 3). After applying, the CLI read the catalog again and published whatever it returned, so
 * a read that couldn't list the views' columns replaced the verified views with an unavailable list,
 * and every Database Views page lost its metadata. `views sync` already kept the last verified views
 * in that case; applying now does the same and reports that the change ran but needs verifying.
 */
import { readMetadataSet } from "../../src/metadata/metadata-files";
import { syncViews } from "../../src/views/sync";
import { cleanupViewProjects, go, project, prompts, save, viewNames } from "../helpers/view-project";

jest.mock("@clack/prompts", () => ({}));
jest.setTimeout(60000);

afterAll(cleanupViewProjects);

test("an incomplete catalog read after a change keeps the last verified views and says the change needs verifying", async () => {
  const p = project();
  const synced = syncViews("sqlite", { baseDir: p.dir, run: p.run, now: () => new Date("2026-12-12T09:00:00Z") });
  expect(synced.ok).toBe(true);
  const before = readMetadataSet(p.dir).views;
  expect(before).toMatchObject({ status: "verified", verifiedAt: "2026-12-12T09:00:00.000Z" });

  const id = save(p, { operation: "create", sql: "CREATE VIEW active_users AS SELECT id, email FROM User WHERE active = 1" });
  // The read after the change can't list the views' columns.
  const read = p.inspect;
  p.inspect = () => {
    const results = read();
    if (viewNames(p).includes("active_users")) results.viewColumns = { error: "database is locked" };
    return results;
  };

  const ui = prompts(true);
  const outcome = await go(p, "prepare", id, ui);

  expect(viewNames(p)).toContain("active_users");
  expect(outcome.ok).toBe(false);
  expect(outcome.message).toContain("The statements ran");
  expect(outcome.message).toContain("database is locked");
  expect(outcome.message).toContain("2026-12-12T09:00:00.000Z");
  expect(outcome.message).toContain("npx acaraje views sync");
  expect(readMetadataSet(p.dir).views).toEqual(before);
});
