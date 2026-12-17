import { registrySource } from "../source";

// A calendar of daily intensity: one column per week, one row per weekday, each day shaded from
// light to dark in a single hue between the lowest and the highest value. Original HTML and CSS,
// no chart library; the exact values are in each day's tooltip and in the accessible list.
export const writeCalendarHeatmap = registrySource(`
import { cn } from "@/lib/utils";
import { formatValue } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";

export interface CalendarDay {
  /** The day, as YYYY-MM-DD. */
  date: string;
  value: number;
}

export interface CalendarHeatmapProps {
  days: CalendarDay[];
  /** Show January through December even when some dates have no data. */
  year?: number;
  dots?: boolean;
  /** Names the value in tooltips and the accessible list, e.g. "Attendance". */
  valueLabel?: string;
  /** Leave Saturday and Sunday out, as for school days. */
  hideWeekends?: boolean;
  /** Shades between the lowest and highest value. */
  steps?: number;
  /** Describes the chart to assistive technology. */
  ariaLabel?: string;
  className?: string;
}

const DAY = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const LONG_DATE = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const NO_DATA = "hsl(var(--muted))";

const toTime = (date: string) => Date.parse(date + "T00:00:00Z");
/** 0 for Monday … 6 for Sunday. */
const weekday = (time: number) => (new Date(time).getUTCDay() + 6) % 7;

/** The shade of step \`step\` (1…steps) of the theme's first chart color. */
export function calendarShade(step: number, steps: number): string {
  const opacity = steps <= 1 ? 1 : 0.2 + (0.8 * (step - 1)) / (steps - 1);
  return "hsl(var(--chart-1) / " + opacity.toFixed(2) + ")";
}

function visibleDay(day: CalendarDay, year?: number, hideWeekends?: boolean) {
  const time = toTime(day.date);
  return (year === undefined || new Date(time).getUTCFullYear() === year) && (!hideWeekends || weekday(time) < 5);
}

export function CalendarHeatmap({ days, year, dots, valueLabel = "Value", hideWeekends = false, steps = 4, ariaLabel, className }: CalendarHeatmapProps) {
  const sorted = days.filter(day => visibleDay(day, year, hideWeekends)).sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) return null;
  const values = new Map(sorted.map((day) => [toTime(day.date), day.value]));
  const min = Math.min(...sorted.map((day) => day.value));
  const max = Math.max(...sorted.map((day) => day.value));
  const stepOf = (value: number) => (max === min ? steps : 1 + Math.min(steps - 1, Math.floor(((value - min) / (max - min)) * steps)));

  const first = year === undefined ? toTime(sorted[0].date) : Date.UTC(year, 0, 1);
  const last = year === undefined ? toTime(sorted[sorted.length - 1].date) : Date.UTC(year, 11, 31);
  const start = first - weekday(first) * DAY;
  const weeks = Math.floor((last - start) / (7 * DAY)) + 1;
  const rows = hideWeekends ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4, 5, 6];
  const gap = 3;
  const gridWidth = (size: number) => weeks * size + (weeks - 1) * gap;
  const columns = { gridTemplateColumns: "repeat(" + weeks + ", minmax(0, 1fr))", gap };

  return (
    <figure className={cn("m-0 flex w-full shrink-0 flex-col gap-2", className)} aria-label={ariaLabel ?? "Calendar of " + valueLabel}>
      <div className="flex gap-2 overflow-x-auto" aria-hidden="true">
        <div className="grid shrink-0 gap-[3px] pt-5 text-[10px] text-muted-foreground" style={{ gridTemplateRows: "repeat(" + rows.length + ", minmax(0, 1fr))" }}>
          {rows.map((row) => (
            <span key={row} className="flex items-center leading-none">
              {row % 2 === 0 ? WEEKDAYS[row] : ""}
            </span>
          ))}
        </div>
        <div className="flex flex-1 flex-col gap-1" style={{ minWidth: gridWidth(10), maxWidth: gridWidth(16) }}>
          <div className="grid h-4 gap-[3px] text-[10px] text-muted-foreground" style={columns}>
            {Array.from({ length: weeks }, (_, week) => {
              const monday = start + week * 7 * DAY;
              const labelDate = Math.max(first, monday);
              const startsMonth = week === 0 || new Date(labelDate).getUTCMonth() !== new Date(Math.max(first, monday - 7 * DAY)).getUTCMonth();
              return (
                <span key={week} className="overflow-visible whitespace-nowrap">
                  {startsMonth ? MONTH.format(labelDate) : ""}
                </span>
              );
            })}
          </div>
          <div className="grid grid-flow-col gap-[3px]" style={{ ...columns, gridTemplateRows: "repeat(" + rows.length + ", minmax(0, 1fr))" }}>
            {Array.from({ length: weeks }, (_, week) =>
              rows.map((row) => {
                const time = start + (week * 7 + row) * DAY;
                if (year !== undefined && (time < first || time > last)) return <span key={time} />;
                const value = values.get(time);
                const date = new Date(time).toISOString().slice(0, 10);
                return (
                  <div
                    key={date}
                    data-date={date}
                    className={cn("aspect-square w-full", dots ? "rounded-full" : "rounded-[3px]")}
                    style={{ background: value === undefined ? NO_DATA : calendarShade(stepOf(value), steps) }}
                    title={LONG_DATE.format(time) + ": " + (value === undefined ? "no data" : valueLabel + " " + formatValue(value))}
                  />
                );
              }),
            )}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-end gap-1.5 text-[10px] text-muted-foreground" aria-hidden="true">
        <span>{formatValue(min)}</span>
        {Array.from({ length: steps }, (_, index) => (
          <span key={index} className="size-2.5 rounded-[3px]" style={{ background: calendarShade(index + 1, steps) }} />
        ))}
        <span>{formatValue(max)}</span>
      </div>
      <figcaption className="sr-only">
        <ul>
          {sorted.map((day) => (
            <li key={day.date}>
              {LONG_DATE.format(toTime(day.date))}: {valueLabel} {formatValue(day.value)}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

export interface CalendarHeatmapCardProps extends Omit<CalendarHeatmapProps, "className">, DashboardCardState {
  title: string;
  description?: string;
  className?: string;
}

export function CalendarHeatmapCard({
  title,
  description,
  className,
  loading,
  error,
  empty,
  emptyMessage,
  ...chart
}: CalendarHeatmapCardProps) {
  const hasDays = chart.days.some(day => visibleDay(day, chart.year, chart.hideWeekends));
  return (
    <DashboardCard
      title={title}
      description={description}
      className={className}
      loading={loading}
      error={error}
      empty={empty ?? !hasDays}
      emptyMessage={emptyMessage}
    >
      <CalendarHeatmap ariaLabel={title} {...chart} />
    </DashboardCard>
  );
}
`);

export default writeCalendarHeatmap;
