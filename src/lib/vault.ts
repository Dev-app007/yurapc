export type CertificateVerificationStatus = "UNVERIFIED" | "VERIFIED" | "EXPIRED";
export type MsmeCategory = "UNCONFIRMED" | "Micro" | "Small" | "Medium" | "Not Applicable";
export type EligibilityOutcome = "GO" | "FIX" | "NO_GO";

export interface CompanyComplianceRecord {
  profile_key: string;
  company_name: string;
  brand_name: string;
  msme_category: MsmeCategory;
  udyam_number: string | null;
  udyam_document_path: string | null;
  msme_verified: boolean;
  annual_turnover_fy1_inr: number | null;
  annual_turnover_fy2_inr: number | null;
  annual_turnover_fy3_inr: number | null;
  turnover_verified: boolean;
  mii_declaration_verified: boolean;
}

export interface ProductRecord {
  id: number;
  model_code: string;
  family_name: string;
  category: string;
  form_factor: string | null;
  cpu_platform: string | null;
  make_in_india_claimed: boolean;
  local_content_percent: number | null;
  local_content_verified: boolean;
  specs_json: Record<string, unknown>;
  spec_status: "DRAFT" | "VERIFIED";
  spec_sheet_path: string | null;
  is_active: boolean;
}

export interface CertificateRecord {
  id: number;
  cert_code: string;
  cert_name: string;
  scope_note: string | null;
  verification_status: CertificateVerificationStatus;
  certificate_number: string | null;
  issuing_body: string | null;
  issued_at: string | null;
  expires_at: string | null;
  document_file_name: string | null;
  document_storage_path: string | null;
  document_sha256: string | null;
  verified_at: string | null;
}

export interface CertificateEvaluation {
  effectiveStatus: CertificateVerificationStatus;
  eligibilityOutcome: EligibilityOutcome;
  warningLevel: "blocked" | "expired" | "expiring_30d" | "expiring_60d" | "expiring_90d" | "healthy";
  daysRemaining: number | null;
  message: string;
}

/**
 * Evaluate a single certificate for validity, expiry alerts (90/60/30d), and eligibility outcome.
 * Rule #4: Any UNVERIFIED, missing-expiry, or EXPIRED certificate ALWAYS returns FIX, never GO.
 */
export function evaluateCertificateStatus(
  cert: Pick<
    CertificateRecord,
    "verification_status" | "certificate_number" | "expires_at" | "document_storage_path"
  >,
  now: Date = new Date()
): CertificateEvaluation {
  if (
    cert.verification_status === "UNVERIFIED" ||
    !cert.certificate_number?.trim() ||
    !cert.expires_at ||
    !cert.document_storage_path?.trim()
  ) {
    return {
      effectiveStatus: "UNVERIFIED",
      eligibilityOutcome: "FIX",
      warningLevel: "blocked",
      daysRemaining: null,
      message: "UNVERIFIED — upload certificate copy with number and expiry date (returns FIX).",
    };
  }

  const expiry = new Date(cert.expires_at);
  if (Number.isNaN(expiry.getTime())) {
    return {
      effectiveStatus: "UNVERIFIED",
      eligibilityOutcome: "FIX",
      warningLevel: "blocked",
      daysRemaining: null,
      message: "Invalid expiry date — re-upload certificate details (returns FIX).",
    };
  }

  const diffDays = Math.ceil((expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0 || cert.verification_status === "EXPIRED") {
    return {
      effectiveStatus: "EXPIRED",
      eligibilityOutcome: "FIX",
      warningLevel: "expired",
      daysRemaining: diffDays,
      message: `EXPIRED (${Math.abs(diffDays)}d ago) — renewal required (returns FIX).`,
    };
  }

  if (diffDays <= 30) {
    return {
      effectiveStatus: "VERIFIED",
      eligibilityOutcome: "GO",
      warningLevel: "expiring_30d",
      daysRemaining: diffDays,
      message: `Verified — URGENT: expires in ${diffDays} day(s).`,
    };
  }

  if (diffDays <= 60) {
    return {
      effectiveStatus: "VERIFIED",
      eligibilityOutcome: "GO",
      warningLevel: "expiring_60d",
      daysRemaining: diffDays,
      message: `Verified — expires in ${diffDays} day(s) (<60d warning).`,
    };
  }

  if (diffDays <= 90) {
    return {
      effectiveStatus: "VERIFIED",
      eligibilityOutcome: "GO",
      warningLevel: "expiring_90d",
      daysRemaining: diffDays,
      message: `Verified — expires in ${diffDays} day(s) (<90d notice).`,
    };
  }

  return {
    effectiveStatus: "VERIFIED",
    eligibilityOutcome: "GO",
    warningLevel: "healthy",
    daysRemaining: diffDays,
    message: `Verified — valid for ${diffDays} day(s).`,
  };
}

/**
 * Evaluate MSME eligibility status.
 * Unconfirmed MSME status ALWAYS returns FIX (never GO).
 */
export function evaluateMsmeEligibility(
  profile: Pick<CompanyComplianceRecord, "msme_category" | "msme_verified" | "udyam_number">
): { outcome: EligibilityOutcome; message: string } {
  if (profile.msme_category === "UNCONFIRMED" || !profile.msme_verified) {
    return {
      outcome: "FIX",
      message: "MSME category is UNCONFIRMED — confirm Micro/Small/Medium and Udyam details (returns FIX).",
    };
  }
  if (profile.msme_category === "Not Applicable" || profile.msme_category === "Medium") {
    return {
      outcome: "NO_GO",
      message: `Category "${profile.msme_category}" does not qualify for Micro & Small Enterprise (MSE) preference.`,
    };
  }
  if (!profile.udyam_number?.trim()) {
    return {
      outcome: "FIX",
      message: "Udyam Registration Number is missing (returns FIX).",
    };
  }
  return {
    outcome: "GO",
    message: `Confirmed ${profile.msme_category} Enterprise (Udyam: ${profile.udyam_number.trim()}).`,
  };
}

/**
 * Validate certificate upload inputs before transitioning from UNVERIFIED to VERIFIED.
 */
export function validateCertificateVerificationInput(
  input: {
    certificateNumber?: string | null;
    expiresAt?: string | null;
    issuingBody?: string | null;
    hasFile: boolean;
  },
  now: Date = new Date()
): { valid: boolean; error?: string; expiryIso?: string } {
  if (!input.hasFile) {
    return {
      valid: false,
      error: "Please attach the actual certificate PDF or scan before marking Verified.",
    };
  }
  const certNo = (input.certificateNumber ?? "").trim();
  if (certNo.length < 3) {
    return {
      valid: false,
      error: "Please enter the official Certificate Number (at least 3 characters).",
    };
  }
  const rawExpiry = (input.expiresAt ?? "").trim();
  if (!rawExpiry) {
    return {
      valid: false,
      error: "Please enter the Certificate Expiry Date.",
    };
  }
  const parsedExpiry = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(rawExpiry) ? `${rawExpiry}T23:59:59+05:30` : rawExpiry
  );
  if (Number.isNaN(parsedExpiry.getTime())) {
    return { valid: false, error: "Expiry date is not a valid date." };
  }
  if (parsedExpiry.getTime() <= now.getTime()) {
    return {
      valid: false,
      error: "This expiry date is already in the past — cannot mark an expired certificate as Verified.",
    };
  }
  return { valid: true, expiryIso: parsedExpiry.toISOString() };
}

export const INITIAL_COMPANY_PROFILE: CompanyComplianceRecord = {
  profile_key: "yurapc_default",
  company_name: "Yuratech Global Private Limited",
  brand_name: "YURAPC",
  msme_category: "UNCONFIRMED",
  udyam_number: null,
  udyam_document_path: null,
  msme_verified: false,
  annual_turnover_fy1_inr: null,
  annual_turnover_fy2_inr: null,
  annual_turnover_fy3_inr: null,
  turnover_verified: false,
  mii_declaration_verified: false,
};

export const INITIAL_YURAPC_PRODUCTS: ProductRecord[] = [
  {
    id: 1,
    model_code: "YD100-TWR-INTEL",
    family_name: "YD100 Desktop",
    category: "Desktop Computers",
    form_factor: "Tower",
    cpu_platform: "Intel",
    make_in_india_claimed: true,
    local_content_percent: null,
    local_content_verified: false,
    specs_json: { notes: "Confirm Intel CPU generations, RAM slots, PCIe, and ports from datasheet." },
    spec_status: "DRAFT",
    spec_sheet_path: null,
    is_active: true,
  },
  {
    id: 2,
    model_code: "YD100-TWR-AMD",
    family_name: "YD100 Desktop",
    category: "Desktop Computers",
    form_factor: "Tower",
    cpu_platform: "AMD",
    make_in_india_claimed: true,
    local_content_percent: null,
    local_content_verified: false,
    specs_json: { notes: "Confirm AMD Ryzen / PRO variants, RAM slots, and ports from datasheet." },
    spec_status: "DRAFT",
    spec_sheet_path: null,
    is_active: true,
  },
  {
    id: 3,
    model_code: "YD100-SFF-INTEL",
    family_name: "YD100 Desktop",
    category: "Desktop Computers",
    form_factor: "SFF",
    cpu_platform: "Intel",
    make_in_india_claimed: true,
    local_content_percent: null,
    local_content_verified: false,
    specs_json: { notes: "Confirm Small Form Factor chassis dimensions and Intel specs." },
    spec_status: "DRAFT",
    spec_sheet_path: null,
    is_active: true,
  },
  {
    id: 4,
    model_code: "YD100-SFF-AMD",
    family_name: "YD100 Desktop",
    category: "Desktop Computers",
    form_factor: "SFF",
    cpu_platform: "AMD",
    make_in_india_claimed: true,
    local_content_percent: null,
    local_content_verified: false,
    specs_json: { notes: "Confirm Small Form Factor AMD specs and TPM details." },
    spec_status: "DRAFT",
    spec_sheet_path: null,
    is_active: true,
  },
  {
    id: 5,
    model_code: "YD100-TNY-INTEL",
    family_name: "YD100 Desktop",
    category: "Desktop Computers",
    form_factor: "Tiny",
    cpu_platform: "Intel",
    make_in_india_claimed: true,
    local_content_percent: null,
    local_content_verified: false,
    specs_json: { notes: "Confirm Tiny 1L volume, VESA mount, and Intel CPU specs." },
    spec_status: "DRAFT",
    spec_sheet_path: null,
    is_active: true,
  },
  {
    id: 6,
    model_code: "YD100-TNY-AMD",
    family_name: "YD100 Desktop",
    category: "Desktop Computers",
    form_factor: "Tiny",
    cpu_platform: "AMD",
    make_in_india_claimed: true,
    local_content_percent: null,
    local_content_verified: false,
    specs_json: { notes: "Confirm Tiny 1L volume and AMD CPU specs." },
    spec_status: "DRAFT",
    spec_sheet_path: null,
    is_active: true,
  },
  {
    id: 7,
    model_code: "YA100",
    family_name: "YA100 All-in-One",
    category: "All-in-One PC",
    form_factor: "All-in-One",
    cpu_platform: "Intel / AMD",
    make_in_india_claimed: true,
    local_content_percent: null,
    local_content_verified: false,
    specs_json: { notes: "Confirm panel size, integrated webcam, speaker, and CPU options." },
    spec_status: "DRAFT",
    spec_sheet_path: null,
    is_active: true,
  },
  {
    id: 8,
    model_code: "YW100",
    family_name: "YW100 Workstation",
    category: "Workstations",
    form_factor: "Workstation",
    cpu_platform: "Intel / AMD",
    make_in_india_claimed: true,
    local_content_percent: null,
    local_content_verified: false,
    specs_json: { notes: "Confirm ECC memory, discrete GPU options, ISV certs, and PSU capacity." },
    spec_status: "DRAFT",
    spec_sheet_path: null,
    is_active: true,
  },
  {
    id: 9,
    model_code: "YM100",
    family_name: "YM100 Monitor",
    category: "Monitors",
    form_factor: "Monitor",
    cpu_platform: "Display",
    make_in_india_claimed: true,
    local_content_percent: null,
    local_content_verified: false,
    specs_json: { notes: "Confirm panel sizes (21.5 / 24 / 27), panel type, HDMI/DP/VGA, brightness." },
    spec_status: "DRAFT",
    spec_sheet_path: null,
    is_active: true,
  },
  {
    id: 10,
    model_code: "YT100",
    family_name: "YT100 Tablet",
    category: "Tablets",
    form_factor: "Tablet",
    cpu_platform: "Tablet",
    make_in_india_claimed: false,
    local_content_percent: null,
    local_content_verified: false,
    specs_json: { notes: "Website does NOT claim Make in India for YT100 Tablet." },
    spec_status: "DRAFT",
    spec_sheet_path: null,
    is_active: true,
  },
];

export const INITIAL_YURAPC_CERTIFICATES: CertificateRecord[] = [
  "ISO_9001|ISO 9001 (Quality Management)",
  "ISO_14001|ISO 14001 (Environmental Management)",
  "ISO_20000_1|ISO 20000-1 (IT Service Management)",
  "ISO_27001|ISO 27001 (Information Security)",
  "ISO_45001|ISO 45001 (Occupational Health & Safety)",
  "BIS|BIS CRS Registration",
  "CE|CE Conformity",
  "ROHS|RoHS Compliance",
  "UL|UL Safety Certification",
  "BEE|BEE Star Rating",
].map((entry, idx) => {
  const [cert_code, cert_name] = entry.split("|");
  return {
    id: idx + 1,
    cert_code,
    cert_name,
    scope_note: "Listed on yurapc.com — UNVERIFIED until certificate PDF, number & expiry are uploaded.",
    verification_status: "UNVERIFIED",
    certificate_number: null,
    issuing_body: null,
    issued_at: null,
    expires_at: null,
    document_file_name: null,
    document_storage_path: null,
    document_sha256: null,
    verified_at: null,
  };
});
