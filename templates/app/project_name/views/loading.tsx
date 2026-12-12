import { code, imp } from "ts-poet";

const ViewsSkeleton = imp("ViewsSkeleton@@/components/routes/skeletons")

export const writeViewsLoading = () => code`
export default function Loading() {
  return <${ViewsSkeleton} />;
}
`;

export default writeViewsLoading;
