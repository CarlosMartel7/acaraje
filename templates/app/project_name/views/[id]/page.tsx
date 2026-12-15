import { code, imp } from "ts-poet";

const Suspense = imp("Suspense@react")
const ViewRowsContent = imp("ViewRowsContent@@/components/routes/views/view-rows")
const CrudListSkeleton = imp("CrudListSkeleton@@/components/routes/skeletons")

// The content reads its page, search, filters and sort from the URL (useSearchParams), hence the Suspense boundary.
export const writeViewRowsPage = () => code`
export default function ViewRowsPage() {
  return (
    <${Suspense} fallback={<${CrudListSkeleton} />}>
      <${ViewRowsContent} />
    </${Suspense}>
  );
}
`.toString({ prefix: '"use client";' });

export default writeViewRowsPage;
