import { registrySource } from "../source";

// A compact feed of recent events: who or what, what happened, and when, newest first. Long
// feeds scroll inside the card instead of stretching it.
export const writeActivityFeed = registrySource(`
import type { ReactNode } from "react";

import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { InitialsAvatar, ItemList, ListItem } from "../shared/item-list";

export interface ActivityItem {
  /** Stable key; defaults to the title and time. */
  id?: string;
  /** Who or what the event is about; also gives the avatar's initials. */
  title: string;
  /** What happened. */
  description?: string;
  /** When, as shown: "2 min ago", "Today, 09:00". */
  time: string;
}

export interface ActivityFeedProps {
  items: ActivityItem[];
  /** Hide the initials avatars for a denser list. */
  hideAvatars?: boolean;
  /** Names the list for assistive technology. */
  ariaLabel?: string;
  className?: string;
}

export function ActivityFeed({ items, hideAvatars = false, ariaLabel, className }: ActivityFeedProps) {
  return (
    <ItemList label={ariaLabel} className={className}>
      {items.map((item) => (
        <ListItem
          key={item.id ?? item.title + " " + item.time}
          leading={hideAvatars ? undefined : <InitialsAvatar name={item.title} />}
          title={item.title}
          description={item.description}
          meta={<time>{item.time}</time>}
        />
      ))}
    </ItemList>
  );
}

export interface ActivityFeedCardProps extends Omit<ActivityFeedProps, "className">, DashboardCardState {
  title: string;
  description?: string;
  /** Aligned with the title, such as a "View all" link. */
  action?: ReactNode;
  className?: string;
}

export function ActivityFeedCard({
  title,
  description,
  action,
  className,
  loading,
  error,
  empty,
  emptyMessage = "No activity yet.",
  ...feed
}: ActivityFeedCardProps) {
  return (
    <DashboardCard
      title={title}
      description={description}
      action={action}
      className={className}
      loading={loading}
      error={error}
      empty={empty ?? feed.items.length === 0}
      emptyMessage={emptyMessage}
    >
      <ActivityFeed ariaLabel={title} {...feed} />
    </DashboardCard>
  );
}
`);

export default writeActivityFeed;
