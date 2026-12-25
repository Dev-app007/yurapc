"use client";

import { sanitizeCsvCell } from "./formatters";

/**
 * Generate a safe CSV file download in the browser using formula-injection protection.
 */
export function downloadCsvFile(
  fileName: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): void {
  const escapedRows = rows.map((row) => row.map(sanitizeCsvCell).join(","));
  const csv = [headers.map(sanitizeCsvCell).join(","), ...escapedRows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
