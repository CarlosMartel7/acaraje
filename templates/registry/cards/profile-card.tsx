import { registrySource } from "../source";

// A profile entry for a dashboard: who (name, initials, subtitle), a few headline stats, and
// labelled details. Long detail lists scroll inside the card.
export const writeProfileCard = registrySource(`
import { type DisplayValue, formatValue } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { InitialsAvatar } from "../shared/item-list";

export interface ProfileStat {
  label: string;
  value: DisplayValue;
}

export interface ProfileDetail {
  label: string;
  value: string;
}

export interface ProfileCardProps extends DashboardCardState {
  /** The card's title, e.g. "Student Profile". */
  title: string;
  description?: string;
  /** The person or record shown. */
  name: string;
  /** A line under the name, such as a grade or a role. */
  subtitle?: string;
  /** Up to three headline numbers. */
  stats?: ProfileStat[];
  details?: ProfileDetail[];
  className?: string;
}

export function ProfileCard({
  title,
  description,
  name,
  subtitle,
  stats = [],
  details = [],
  className,
  loading,
  error,
  empty,
  emptyMessage,
}: ProfileCardProps) {
  return (
    <DashboardCard
      title={title}
      description={description}
      className={className}
      loading={loading}
      error={error}
      empty={empty}
      emptyMessage={emptyMessage}
      contentClassName="gap-4"
    >
      <div className="flex min-w-0 items-center gap-3">
        <InitialsAvatar name={name} size="lg" />
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-foreground">{name}</p>
          {subtitle ? <p className="truncate text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
      </div>
      {stats.length > 0 ? (
        <dl className="m-0 grid grid-cols-3 gap-2">
          {stats.slice(0, 3).map((stat) => (
            <div key={stat.label} className="flex min-w-0 flex-col-reverse rounded-lg bg-muted/50 px-3 py-2">
              <dt className="truncate text-xs text-muted-foreground">{stat.label}</dt>
              <dd className="m-0 text-lg font-semibold tabular-nums text-foreground">{formatValue(stat.value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {details.length > 0 ? (
        <dl className="m-0 flex flex-col divide-y divide-border text-sm">
          {details.map((detail) => (
            <div key={detail.label} className="flex min-w-0 items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
              <dt className="shrink-0 text-muted-foreground">{detail.label}</dt>
              <dd className="m-0 truncate text-right font-medium text-foreground">{detail.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </DashboardCard>
  );
}
`);

export default writeProfileCard;
