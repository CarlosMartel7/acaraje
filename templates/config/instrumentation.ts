import { code } from "ts-poet";

// NOTE: the original source destructured "ensureStorageBucketReady" from a dynamic import of
// "./lib/storage", but that barrel only exports the driver aliased as "ensureBucketReady" (see
// templates/lib/storage/index.ts) — fixed to the name that actually exists.
export const writeInstrumentation = () => code`
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureBucketReady } = await import("./lib/storage");
    // A store that's down or misconfigured must not stop the panel: sign-in and the CRUD pages
    // keep working, and Drive reports the storage error when it's opened.
    try {
      await ensureBucketReady();
    } catch (err) {
      console.error("The panel's storage isn't ready; Drive will report errors until it is:", err);
    }
  }
}
`;

export default writeInstrumentation;
