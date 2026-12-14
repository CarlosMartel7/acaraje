import { registrySource } from "../source";

// The list foundation of feeds and composed blocks: rows with an optional leading avatar or icon,
// a title, a secondary line, and meta text or a trailing element. Rows stay one line tall per text
// and truncate rather than wrap, so lists keep their rhythm inside fixed-height cards.
export const writeItemList = registrySource(`
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface ItemListProps {
  /** Names the list for assistive technology. */
  label?: string;
  /** Draw a line between rows. */
  divided?: boolean;
  className?: string;
  children: ReactNode;
}

export function ItemList({ label, divided = true, className, children }: ItemListProps) {
  return (
    <ul aria-label={label} className={cn("m-0 flex list-none flex-col p-0", divided && "divide-y divide-border", className)}>
      {children}
    </ul>
  );
}

export interface ListItemProps {
  title: ReactNode;
  description?: ReactNode;
  /** An avatar or icon before the text. */
  leading?: ReactNode;
  /** Short text on the right, such as a time or a value. */
  meta?: ReactNode;
  /** An element after the meta text, such as a badge or a menu. */
  trailing?: ReactNode;
  className?: string;
}

export function ListItem({ title, description, leading, meta, trailing, className }: ListItemProps) {
  return (
    <li className={cn("flex min-w-0 items-center gap-3 py-2.5 first:pt-0 last:pb-0", className)}>
      {leading ? <div className="shrink-0">{leading}</div> : null}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">{title}</p>
        {description ? <p className="truncate text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {meta ? <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{meta}</span> : null}
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </li>
  );
}

/** Up to two initials from a name: "Entry 12" → "E1", "Ada Lovelace" → "AL". */
export function initials(name: string): string {
  const words = name.trim().split(/\\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

export interface InitialsAvatarProps {
  name: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const AVATAR_SIZE = { sm: "size-8 text-xs", md: "size-10 text-sm", lg: "size-14 text-lg" };

/** A round avatar with the name's initials; the name itself is read from the surrounding text. */
export function InitialsAvatar({ name, size = "sm", className }: InitialsAvatarProps) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex items-center justify-center rounded-full bg-muted font-medium text-muted-foreground", AVATAR_SIZE[size], className)}
    >
      {initials(name)}
    </span>
  );
}
`);

export default writeItemList;
