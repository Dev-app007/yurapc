const IST_TIMEZONE = "Asia/Kolkata";

const istDateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIMEZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const istDateOnlyFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIMEZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const inrExactFormatter = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 0,
});

export type ClosingUrgencyBucket =
  | "expired"
  | "under_24h"
  | "under_3d"
  | "under_7d"
  | "upcoming";

/**
 * Format any timestamp in strict IST (`Asia/Kolkata`), e.g. `25 Dec 2026, 17:30 IST`.
 */
export function formatIstDateTime(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return "Invalid IST date";
  }
  return `${istDateTimeFormatter.format(date)} IST`;
}

/**
 * Format an ISO/Date timestamp into `YYYY-MM-DD HH:mm` in strict IST for form inputs.
 */
export function formatIstInputDateTime(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

/**
 * Format a date in IST without time, e.g. `25 Dec 2026`.
 */
export function formatIstDateOnly(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return "Invalid IST date";
  }
  return istDateOnlyFormatter.format(date);
}

/**
 * Classify how close a tender closing timestamp is from `now` (used for 7d / 3d / 24h alerts).
 */
export function getClosingUrgency(
  closingAt: Date | string,
  now: Date = new Date()
): { bucket: ClosingUrgencyBucket; hoursRemaining: number; label: string } {
  const closingDate = closingAt instanceof Date ? closingAt : new Date(closingAt);
  const diffMs = closingDate.getTime() - now.getTime();
  const hoursRemaining = Math.floor(diffMs / (1000 * 60 * 60));

  if (diffMs <= 0) {
    return { bucket: "expired", hoursRemaining, label: "Closed" };
  }
  if (diffMs <= 24 * 60 * 60 * 1000) {
    const h = Math.max(1, hoursRemaining);
    return { bucket: "under_24h", hoursRemaining, label: `${h}h left` };
  }
  if (diffMs <= 3 * 24 * 60 * 60 * 1000) {
    const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
    return { bucket: "under_3d", hoursRemaining, label: `${days}d left` };
  }
  if (diffMs <= 7 * 24 * 60 * 60 * 1000) {
    const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
    return { bucket: "under_7d", hoursRemaining, label: `${days}d left` };
  }
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  return { bucket: "upcoming", hoursRemaining, label: `${days}d left` };
}

/**
 * Format INR amounts in Indian Lakh (`L`) and Crore (`Cr`), e.g. `₹12.50 L`, `₹1.45 Cr`.
 * Values below ₹1 Lakh display with Indian comma grouping (`₹95,000`).
 */
export function formatInrLakhCrore(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) {
    return "Not stated";
  }
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);

  if (abs >= 10_000_000) {
    return `${sign}₹${(abs / 10_000_000).toFixed(2)} Cr`;
  }
  if (abs >= 100_000) {
    return `${sign}₹${(abs / 100_000).toFixed(2)} L`;
  }
  return `${sign}₹${inrExactFormatter.format(Math.round(abs))}`;
}

/**
 * Format exact rupee amount with Indian numbering commas, e.g. `₹12,50,000`.
 */
export function formatInrExact(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) {
    return "Not stated";
  }
  const sign = amount < 0 ? "-" : "";
  return `${sign}₹${inrExactFormatter.format(Math.round(Math.abs(amount)))}`;
}

/**
 * Prevent spreadsheet CSV formula injection by prefixing risky leading characters with `'`.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const formulaPrefixPattern = /^[\t\r\n ]*[=+\-@]/;
  const escaped = formulaPrefixPattern.test(raw) ? `'${raw}` : raw;
  const needsQuotes = /[",\r\n]/.test(escaped);
  return needsQuotes ? `"${escaped.replace(/"/g, '""')}"` : escaped;
}
