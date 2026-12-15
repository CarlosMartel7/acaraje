import { code, imp } from "ts-poet";

const Suspense = imp("Suspense@react")
const RoutinesContent = imp("RoutinesContent@@/components/routes/routines")
const RoutinesSkeleton = imp("RoutinesSkeleton@@/components/routes/skeletons")

// The content reads the selected routine from the URL (useSearchParams), hence the Suspense boundary.
export const writeRoutinesPage = () => code`
export default function RoutinesPage() {
  return (
    <${Suspense} fallback={<${RoutinesSkeleton} />}>
      <${RoutinesContent} />
    </${Suspense}>
  );
}
`.toString({ prefix: '"use client";' });

export default writeRoutinesPage;
