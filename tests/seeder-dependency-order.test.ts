import { generateComponents } from "../src/steps/generate-components";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";

afterAll(cleanupProjects);

function prismaSchema(customerDependency: string) {
  return `
datasource db {
  provider = "sqlite"
  url = "file:./test.db"
}
model Invoice {
  id Int @id
  customerId Int
  customer Customer @relation("Owner", fields: [customerId], references: [id])
  preferredBy Customer[] @relation("Preferred")
}
model Customer {
  id Int @id
  invoices Invoice[] @relation("Owner")
  ${customerDependency}
}
`;
}

function sqlSchema(customerDependency: string) {
  return `
CREATE TABLE Invoice (
  id INTEGER PRIMARY KEY,
  customerId INTEGER NOT NULL REFERENCES Customer(id)
);
CREATE TABLE Customer (
  id INTEGER PRIMARY KEY${customerDependency}
);
`;
}

describe.each(["prisma", "pure-sql"] as const)("%s seeder dependency order", (orm) => {
  test.each(["rest", "trpc"] as const)("%s lists and executes the required order and refuses cycles before writing", async (api) => {
    for (const cycle of [false, true]) {
      const schema = orm === "prisma"
        ? prismaSchema(cycle
          ? 'preferredId Int\n  preferred Invoice @relation("Preferred", fields: [preferredId], references: [id])'
          : 'preferredId Int?\n  preferred Invoice? @relation("Preferred", fields: [preferredId], references: [id])')
        : sqlSchema(`,\n  preferredId INTEGER ${cycle ? "NOT NULL " : ""}REFERENCES Invoice(id)`);
      const dir = generatedProject({ orm, api, schema });
      generateComponents("Acaraje", api, dir);
      const { parsedSchema } = loadGeneratedModule(dir, "lib/parsed-schema.ts");
      const mutation = jest.fn(async () => ({ created: 1, errors: [] }));
      const controller = loadGeneratedModule(dir, "components/routes/seeder/[[api-calls]].tsx", {
        react: {
          useCallback: (callback: unknown) => callback,
          useEffect: () => {},
          useMemo: (callback: () => unknown) => callback(),
          useState: (value: unknown) => [value, jest.fn()],
        },
        "@/query/hooks/use-schemas": { useSchemas: () => ({ data: parsedSchema }) },
        "@/query/hooks/use-seed": {
          useSeedCounts: () => ({}),
          useSeederConfig: () => ({}),
          useSeedModel: () => ({ mutateAsync: mutation }),
          useSetSeederConfigCache: () => jest.fn(),
        },
        "@/lib/notify": { notify: { track: (operation: unknown) => operation } },
      }).default();
      await controller.seedAll();
      if (cycle) {
        expect(controller.blocked).toEqual(["Invoice", "Customer"]);
        expect(mutation).not.toHaveBeenCalled();
        await controller.seedModel("Customer");
        expect(mutation).toHaveBeenCalledWith({ modelName: "Customer", count: 5 });
      } else {
        expect(controller.blocked).toEqual([]);
        expect(controller.models.map((model: { name: string }) => model.name)).toEqual(["Customer", "Invoice"]);
        expect(mutation.mock.calls).toEqual([[{ modelName: "Customer", count: 5 }], [{ modelName: "Invoice", count: 5 }]]);
      }
    }
  });
});
