import { code, imp } from "ts-poet";

const Skeleton = imp("Skeleton@@/components/ui/skeleton");

export const writeAuditLoading = () => code`
export default function Loading() {
  return (
    <div className="space-y-5 p-6">
      <${Skeleton} className="h-7 w-40" />
      <${Skeleton} className="h-[38px] w-full" />
      <div className="space-y-2">
        {Array.from({ length: 6 }, (_, i) => (
          <${Skeleton} key={i} className="h-10 w-full" />
        ))}
      </div>
    </div>
  );
}
`;

export default writeAuditLoading;
