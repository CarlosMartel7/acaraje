import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

import writeCardComponent from "../../templates/components/ui/card";
import writeSkeletonComponent from "../../templates/components/ui/skeleton";
import writeButtonComponent from "../../templates/components/ui/button";
import writeInputComponent from "../../templates/components/ui/input";
import writeSelectComponent from "../../templates/components/ui/select";
import writeTabsComponent from "../../templates/components/ui/tabs";

const ROOT = path.join(__dirname, "..", "..");
const TSC = path.join(ROOT, "node_modules", ".bin", "tsc");
const STUBS_DIR = ".acaraje-type-check";
const modules = (...segments: string[]) => path.join(ROOT, "node_modules", ...segments);

/**
 * Writes the panel UI files Registry components and the Whiteboard import through "@/" into `dir`
 * (a panel root), as `acaraje init` generates them.
 * lib/utils.ts is stubbed by its signature when type-checking (it needs clsx and tailwind-merge).
 */
export function writePanelBase(dir: string): void {
  const write = (file: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  };
  write("components/ui/card.tsx", writeCardComponent().toString());
  write("components/ui/skeleton.tsx", writeSkeletonComponent().toString());
  write("components/ui/button.tsx", writeButtonComponent().toString());
  write("components/ui/input.tsx", writeInputComponent().toString());
  write("components/ui/select.tsx", writeSelectComponent().toString());
  write("components/ui/tabs.tsx", writeTabsComponent().toString());
}

/**
 * Type-checks React code in a panel (`dir`) the way `next build` does — strict, with the "@/"
 * alias and the React automatic JSX runtime — against the real React, Recharts and lucide-react
 * types this repository installs. `include` lists globs relative to the panel root. Returns ""
 * when the compiler exits cleanly and its diagnostics otherwise.
 */
export function typeCheckReact(dir: string, include: string[], options: { declarations?: Record<string, string> } = {}): string {
  const stubs = path.join(dir, STUBS_DIR);
  fs.mkdirSync(stubs, { recursive: true });
  // Extra modules declared by signature, e.g. "@/lib/db" without its database driver's types.
  const declared = Object.entries(options.declarations ?? {}).map(([id, declaration], index) => {
    fs.writeFileSync(path.join(stubs, `declared-${index}.d.ts`), declaration);
    return [id, [`./declared-${index}.d.ts`]] as const;
  });
  fs.writeFileSync(path.join(stubs, "utils.d.ts"), "export declare function cn(...inputs: unknown[]): string;\n");
  // The Whiteboard's layout guards its routes with notFound(); its editor reads its own URL.
  fs.writeFileSync(
    path.join(stubs, "next-navigation.d.ts"),
    "export declare function notFound(): never;\nexport declare function usePathname(): string;\n",
  );
  const tsconfig = path.join(stubs, "tsconfig.json");
  fs.writeFileSync(
    tsconfig,
    JSON.stringify({
      compilerOptions: {
        target: "ES2015",
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["ES2022", "DOM", "DOM.Iterable"],
        jsx: "react-jsx",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        isolatedModules: true,
        // Panels install @types/node; the Whiteboard layout reads process.env.NODE_ENV.
        types: ["node"],
        typeRoots: [modules("@types")],
        paths: {
          ...Object.fromEntries(declared),
          "@/lib/utils": ["./utils.d.ts"],
          "next/navigation": ["./next-navigation.d.ts"],
          "@/*": ["../*"],
          react: [modules("@types", "react")],
          "react/*": [modules("@types", "react", "*")],
          "react-dom": [modules("@types", "react-dom")],
          recharts: [modules("recharts")],
          "lucide-react": [modules("lucide-react")],
          kysely: [modules("kysely")],
        },
      },
      include: include.map((glob) => `../${glob}`),
    }),
  );
  try {
    execFileSync(TSC, ["-p", tsconfig], { cwd: dir, encoding: "utf-8", stdio: "pipe" });
    return "";
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return `${failure.stdout ?? ""}${failure.stderr ?? ""}` || `tsc exited with code ${failure.status}`;
  }
}
