import { code, imp } from "ts-poet";

const ViewsContent = imp("ViewsContent@@/components/routes/views")

export const writeViewsPage = () => code`
export default function ViewsPage() {
  return <${ViewsContent} />;
}
`.toString({ prefix: '"use client";' });

export default writeViewsPage;
