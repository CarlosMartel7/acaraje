import { registrySource } from "../source";

export const writeFormat = registrySource(`
/** A value as shown on a dashboard: numbers grouped by locale, text as given. */
export type DisplayValue = number | string;

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const compactFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function formatValue(value: DisplayValue): string {
  return typeof value === "number" ? numberFormat.format(value) : value;
}

/** Short axis labels: 1,200 → 1.2K. */
export function formatCompact(value: number): string {
  return compactFormat.format(value);
}

/** A share of a total, as "42.5%". */
export function formatShare(value: number, total: number): string {
  if (total === 0) return "0%";
  return numberFormat.format((value / total) * 100) + "%";
}

/** A relative change in percent, signed: +4.2%, -1.5%, 0%. */
export function formatChange(change: number): string {
  const sign = change > 0 ? "+" : "";
  return sign + numberFormat.format(change) + "%";
}
`);

export default writeFormat;
