import { code, imp } from "ts-poet";

const RoutinesSkeleton = imp("RoutinesSkeleton@@/components/routes/skeletons")

export const writeRoutinesLoading = () => code`
export default function Loading() {
  return <${RoutinesSkeleton} />;
}
`;

export default writeRoutinesLoading;
