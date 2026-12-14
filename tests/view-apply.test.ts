/**
 * `acaraje views prepare` and `apply`: a view change saved by the panel's local SQL manager becomes a
 * migration file, and is applied only after a separate confirmation and a fresh check that the
 * database still holds what was reviewed. Nothing cascades. The flow runs against a real SQLite
 * database; only the project's processes are stand-ins: scripts/acaraje-catalog.ts runs the real
 * catalog queries, scripts/acaraje-views.ts is answered by the generated panel modules it would load
 * (lib/views/verify.ts, lib/triggers/target.ts) and the project's Prisma CLI by a function that runs
 * the SQL file it is given.
 */
import fs from "fs";
import path from "path";

import { readMetadataSet } from "../src/metadata/metadata-files";
import { readViewProposal, viewMigrationSql } from "../src/views/proposal-file";
import { DATABASE_URL, NOW, catalogOf, cleanupViewProjects, go, project, prompts, save, viewNames, viewSql } from "./helpers/view-project";

// The command's own prompts are replaced by the ones each test passes in.
jest.mock("@clack/prompts", () => ({}));

jest.setTimeout(60000);

afterAll(cleanupViewProjects);

const CREATE = "CREATE VIEW active_users AS SELECT id, email FROM User WHERE active = 1";

describe("acaraje views prepare", () => {
  test("--prepare-only writes the reviewed statements as a migration and leaves the database alone", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    const ui = prompts();

    const outcome = await go(p, "prepare", id, ui, { prepareOnly: true });

    expect(outcome).toEqual({ ok: true, message: `Prepared. Nothing was applied to the database. Apply it with \`npx acaraje views apply ${id}\`.` });
    expect(ui.asked).toEqual([]);
    const file = path.join(p.dir, "database", "view-migrations", `20261212123456_acaraje_views_${id}.sql`);
    expect(fs.readFileSync(file, "utf-8")).toBe(viewMigrationSql((readViewProposal(id, p.dir) as { proposal: Views.Proposal }).proposal));
    expect(fs.readFileSync(file, "utf-8")).toContain('CREATE VIEW "active_users" AS\nSELECT id, email FROM User WHERE active = 1;');
    expect(viewNames(p)).toEqual(["base", "lonely", "reader"]);
    expect(ui.log.join("\n")).toContain("Create view active_users");
  });

  test("declining the separate confirmation applies nothing", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    const ui = prompts(false);

    const outcome = await go(p, "prepare", id, ui);

    expect(ui.asked).toEqual(["Apply this change to sqlite · dev.db now?"]);
    expect(outcome).toEqual({ ok: true, message: `Not applied: the database wasn't changed. Apply it later with \`npx acaraje views apply ${id}\`.` });
    expect(viewNames(p)).toEqual(["base", "lonely", "reader"]);
    expect(p.calls).not.toContain("acaraje-views.ts apply");
  });

  test("an unknown or malformed id is refused before anything runs", async () => {
    const p = project();
    expect(await go(p, "prepare", "nope")).toEqual({ ok: false, message: '"nope" isn\'t a proposal id: the panel gives 16 hexadecimal digits.' });
    expect((await go(p, "prepare", "0123456789abcdef")).message).toContain("There is no saved view proposal 0123456789abcdef");
    expect(p.calls).toEqual([]);
  });
});

describe("acaraje views apply", () => {
  test("needs a prepared migration", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    expect(await go(p, "apply", id)).toEqual({ ok: false, message: `Proposal ${id} hasn't been prepared yet. Run \`npx acaraje views prepare ${id}\` first.` });
  });

  test("creates the view after confirmation, records the views for the panel and confirms the outcome", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    await go(p, "prepare", id, prompts(), { prepareOnly: true });
    p.calls.length = 0;
    const ui = prompts();

    const outcome = await go(p, "apply", id, ui);

    expect(outcome).toEqual({ ok: true, message: "The panel shows the installed views as they are now." });
    expect(viewNames(p)).toEqual(["active_users", "base", "lonely", "reader"]);
    expect(ui.log).toContain("Applied and verified:\n  - active_users is installed.");
    // Checked when the command starts and again right before applying.
    expect(p.calls.filter((call) => call === "acaraje-views.ts check")).toHaveLength(2);
    const views = readMetadataSet(p.dir).views;
    expect(views).toMatchObject({ status: "verified", verifiedAt: NOW.toISOString(), dialect: "sqlite" });
    expect(views?.status === "verified" && views.views?.map((view) => view.name)).toEqual(["active_users", "base", "lonely", "reader"]);
  });

  test("an edit keeps the views that read it working: drop and create in one transaction", async () => {
    const p = project();
    const base = catalogOf(p.db).views!.find((view) => view.name === "base")!;
    const id = save(p, { operation: "edit", id: base.id, sql: "CREATE VIEW base AS SELECT id, email, name FROM User" });

    expect(await go(p, "prepare", id)).toMatchObject({ ok: true });

    expect(viewSql(p, "base")).toBe('CREATE VIEW "base" AS\nSELECT id, email, name FROM User');
    expect(p.db.prepare("SELECT * FROM reader").all()).toEqual([]);
  });

  test("a Prisma project gets a Prisma migration, run with prisma db execute and recorded as applied", async () => {
    const p = project({ orm: "prisma", prismaMigrations: true });
    const lonely = catalogOf(p.db).views!.find((view) => view.name === "lonely")!;
    const id = save(p, { operation: "drop", id: lonely.id });

    expect(await go(p, "prepare", id)).toEqual({ ok: true, message: "The panel shows the installed views as they are now." });

    expect(fs.existsSync(path.join(p.dir, "prisma", "migrations", `20261212123456_acaraje_views_${id}`, "migration.sql"))).toBe(true);
    expect(viewNames(p)).toEqual(["base", "reader"]);
    expect(p.calls).toEqual(expect.arrayContaining(["prisma db execute", "prisma migrate resolve"]));
    expect(p.calls).not.toContain("acaraje-views.ts apply");
  });
});

describe("a saved proposal is refused when it no longer applies", () => {
  test("for another database than DATABASE_URL points to", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    p.databaseUrl = "file:./other.db";

    const outcome = await go(p, "prepare", id);

    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("The proposal was reviewed for dev.db, but DATABASE_URL points to other.db.");
    expect(fs.existsSync(path.join(p.dir, "database", "view-migrations"))).toBe(false);
  });

  test("when the view changed since the review", async () => {
    const p = project();
    const lonely = catalogOf(p.db).views!.find((view) => view.name === "lonely")!;
    const id = save(p, { operation: "edit", id: lonely.id, sql: "CREATE VIEW lonely AS SELECT id, email FROM User" });
    p.db.exec("DROP VIEW lonely; CREATE VIEW lonely AS SELECT id FROM User");

    const outcome = await go(p, "prepare", id);

    expect(outcome).toEqual({ ok: false, message: "This change can't be prepared:\n  - lonely changed since the proposal was reviewed.\nReview the change again in the panel and save a new proposal." });
  });

  test("when a view or table now holds the name it creates", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    p.db.exec("CREATE TABLE active_users (id INTEGER)");

    expect((await go(p, "prepare", id)).message).toContain("A table named active_users now exists");
  });

  test("when a view now reads the one it drops, and when the database changed while the question was open", async () => {
    const p = project();
    const lonely = catalogOf(p.db).views!.find((view) => view.name === "lonely")!;
    const id = save(p, { operation: "drop", id: lonely.id });
    await go(p, "prepare", id, prompts(), { prepareOnly: true });
    p.db.exec("CREATE VIEW newcomer AS SELECT id FROM lonely");

    expect((await go(p, "apply", id)).message).toContain("lonely is now read by newcomer, so it can't be dropped (nothing cascades).");

    p.db.exec("DROP VIEW newcomer");
    const ui = prompts();
    ui.value.ask = async () => {
      p.db.exec("CREATE VIEW latecomer AS SELECT id FROM lonely");
      return true;
    };
    const outcome = await go(p, "apply", id, ui);
    expect(outcome.message).toContain("The database changed before the change was applied, so nothing was run");
    expect(viewNames(p)).toContain("lonely");
  });

  test("when the proposal file or its prepared migration was edited", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    await go(p, "prepare", id, prompts(), { prepareOnly: true });
    const migration = path.join(p.dir, "database", "view-migrations", `20261212123456_acaraje_views_${id}.sql`);
    fs.appendFileSync(migration, "DROP TABLE User;\n");

    const ui = prompts();
    const outcome = await go(p, "apply", id, ui);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("The change wasn't applied");
    expect(ui.log).toContain("WARN Applying failed: The prepared migration differs from the reviewed proposal. Review and prepare it again.");
    expect(viewNames(p)).toEqual(["base", "lonely", "reader"]);
    expect(p.db.prepare("SELECT name FROM sqlite_master WHERE name = 'User'").get()).toBeTruthy();

    const file = path.join(p.dir, ".acaraje", "view-proposals", `${id}.json`);
    const proposal = JSON.parse(fs.readFileSync(file, "utf-8"));
    proposal.statements = ["DROP TABLE User"];
    fs.writeFileSync(file, JSON.stringify(proposal));
    expect((await go(p, "prepare", id)).message).toContain("The proposal file doesn't match its id: it was changed after it was saved.");
  });
});
