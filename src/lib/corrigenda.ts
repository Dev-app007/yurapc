import { formatInrLakhCrore, formatIstDateTime } from "./formatters";

export interface TenderSnapshot {
  title: string;
  buyer_name: string;
  department_name: string | null;
  state_code: string | null;
  category: string | null;
  estimated_value_inr: number | null;
  emd_amount_inr: number | null;
  closing_at: string;
}

export interface CorrigendumFieldDiff {
  field: keyof TenderSnapshot;
  label: string;
  beforeValue: string;
  afterValue: string;
}

const FIELD_LABELS: Array<{ key: keyof TenderSnapshot; label: string; kind: "text" | "inr" | "ist" }> = [
  { key: "closing_at", label: "Closing Date & Time (IST)", kind: "ist" },
  { key: "estimated_value_inr", label: "Estimated Value", kind: "inr" },
  { key: "emd_amount_inr", label: "EMD Amount", kind: "inr" },
  { key: "title", label: "Tender Title", kind: "text" },
  { key: "buyer_name", label: "Buyer / Organization", kind: "text" },
  { key: "department_name", label: "Department", kind: "text" },
  { key: "category", label: "Product Category", kind: "text" },
  { key: "state_code", label: "State", kind: "text" },
];

function formatSnapshotField(
  value: string | number | null | undefined,
  kind: "text" | "inr" | "ist"
): string {
  if (value === null || value === undefined || value === "") {
    return "Not specified";
  }
  if (kind === "inr") {
    return formatInrLakhCrore(typeof value === "number" ? value : Number(value));
  }
  if (kind === "ist") {
    return formatIstDateTime(String(value));
  }
  return String(value);
}

function valuesDiffer(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
  kind: "text" | "inr" | "ist"
): boolean {
  if (a === null || a === undefined || a === "") {
    return !(b === null || b === undefined || b === "");
  }
  if (b === null || b === undefined || b === "") {
    return true;
  }
  if (kind === "ist") {
    return new Date(String(a)).getTime() !== new Date(String(b)).getTime();
  }
  if (kind === "inr") {
    return Number(a) !== Number(b);
  }
  return String(a).trim() !== String(b).trim();
}

/**
 * Compute exact field-by-field Before/After differences for a tender corrigendum.
 * Formats timestamps strictly in IST and rupee values in Lakh/Crore.
 */
export function computeCorrigendumDiff(
  before: TenderSnapshot,
  after: TenderSnapshot
): {
  changedFields: Array<keyof TenderSnapshot>;
  diffs: CorrigendumFieldDiff[];
} {
  const changedFields: Array<keyof TenderSnapshot> = [];
  const diffs: CorrigendumFieldDiff[] = [];

  for (const meta of FIELD_LABELS) {
    const prev = before[meta.key];
    const next = after[meta.key];
    if (valuesDiffer(prev, next, meta.kind)) {
      changedFields.push(meta.key);
      diffs.push({
        field: meta.key,
        label: meta.label,
        beforeValue: formatSnapshotField(prev, meta.kind),
        afterValue: formatSnapshotField(next, meta.kind),
      });
    }
  }

  return { changedFields, diffs };
}
