import type { TenderSourceRecord } from "./sources";

export interface AiEngineRecord {
  id: number;
  engineKey: string;
  displayName: string;
  category: "llm" | "ocr";
  costTier: "free" | "paid";
  isEnabled: boolean;
  priorityOrder: number;
  usageMode?: "free_relay" | "smart_hybrid" | "best_result_everywhere";
  secretConfigured?: boolean;
  status: "ready" | "cooldown" | "disabled";
  note: string;
}

export interface AuditLogEntry {
  id: number;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface ActionCenterSampleItem {
  id: string;
  title: string;
  portalAndRef: string;
  closingAt: string | null;
  estimatedValueInr: number | null;
  statusLabel: string;
  statusTone: "urgent" | "blocked" | "info";
  ownerName: string;
  sampleTag: "[SAMPLE DATA]";
}

export const INITIAL_SAMPLE_SOURCES: TenderSourceRecord[] = [
  {
    id: 1,
    sourceKey: "csv_upload",
    displayName: "Manual CSV Upload",
    sourceType: "csv_upload",
    isEnabled: true,
    description: "Import tender spreadsheets exported from authorised portals.",
    legalApprovedBy: null,
    legalApprovedAt: null,
    legalNotes: null,
    lastRunAt: "2026-12-25T05:30:00Z",
    lastHealthStatus: "healthy",
    lastErrorMessage: null,
  },
  {
    id: 2,
    sourceKey: "pdf_upload",
    displayName: "Direct PDF Bid Upload",
    sourceType: "pdf_upload",
    isEnabled: true,
    description: "Upload bid PDFs, BOQs, ATCs, and corrigenda directly for extraction.",
    legalApprovedBy: null,
    legalApprovedAt: null,
    legalNotes: null,
    lastRunAt: "2026-12-25T05:30:00Z",
    lastHealthStatus: "healthy",
    lastErrorMessage: null,
  },
  {
    id: 3,
    sourceKey: "alert_email",
    displayName: "Forwarded Alert Emails",
    sourceType: "alert_email",
    isEnabled: true,
    description: "Parse tender alert emails forwarded by YURAPC staff into BidCommand.",
    legalApprovedBy: null,
    legalApprovedAt: null,
    legalNotes: null,
    lastRunAt: null,
    lastHealthStatus: "idle",
    lastErrorMessage: null,
  },
  {
    id: 4,
    sourceKey: "licensed_feed",
    displayName: "Licensed Tender Feed Connector",
    sourceType: "licensed_feed",
    isEnabled: false,
    description: "Adapter ready for your commercial tender feed API key.",
    legalApprovedBy: null,
    legalApprovedAt: null,
    legalNotes: null,
    lastRunAt: null,
    lastHealthStatus: "disabled",
    lastErrorMessage: null,
  },
  {
    id: 5,
    sourceKey: "approved_public_page",
    displayName: "Lawyer-Approved Public Notice Pages",
    sourceType: "approved_public_page",
    isEnabled: false,
    description: "Locked OFF by default. Requires lawyer name and approval date before enabling.",
    legalApprovedBy: null,
    legalApprovedAt: null,
    legalNotes: "Awaiting written legal sign-off.",
    lastRunAt: null,
    lastHealthStatus: "disabled",
    lastErrorMessage: null,
  },
];

export const INITIAL_AI_ENGINES: AiEngineRecord[] = [
  {
    id: 1,
    engineKey: "gemini_free",
    displayName: "Google Gemini (Free Tier)",
    category: "llm",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 1,
    status: "ready",
    note: "Free Relay #1 — Long-context tender PDF reader (avoid confidential pricing on free tier).",
  },
  {
    id: 2,
    engineKey: "groq_free",
    displayName: "Groq (Free Tier)",
    category: "llm",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 2,
    status: "ready",
    note: "Free Relay #2 — Automatically takes over if Gemini hits a limit.",
  },
  {
    id: 3,
    engineKey: "openrouter_free",
    displayName: "OpenRouter (:free Models)",
    category: "llm",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 3,
    status: "ready",
    note: "Free Relay #3 — Backup across open-weight :free models.",
  },
  {
    id: 4,
    engineKey: "ollama_local",
    displayName: "Local Ollama (On-Mac Private)",
    category: "llm",
    costTier: "free",
    isEnabled: false,
    priorityOrder: 4,
    status: "disabled",
    note: "Optional ₹0 private fallback on your Mac with zero external network calls.",
  },
  {
    id: 5,
    engineKey: "anthropic_paid",
    displayName: "Anthropic Claude (Paid Best-Result)",
    category: "llm",
    costTier: "paid",
    isEnabled: false,
    priorityOrder: 10,
    status: "disabled",
    note: "Switched OFF in $0 free mode. Activate anytime for complex ATC & legal drafts.",
  },
  {
    id: 6,
    engineKey: "openai_paid",
    displayName: "OpenAI GPT (Paid Best-Result)",
    category: "llm",
    costTier: "paid",
    isEnabled: false,
    priorityOrder: 11,
    status: "disabled",
    note: "Switched OFF in $0 free mode.",
  },
  {
    id: 7,
    engineKey: "pymupdf_local",
    displayName: "Direct Digital PDF Reader",
    category: "ocr",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 1,
    status: "ready",
    note: "Free OCR #1 — Instant text extraction on selectable PDFs.",
  },
  {
    id: 8,
    engineKey: "docling_paddleocr",
    displayName: "Docling + PaddleOCR (Hindi + English)",
    category: "ocr",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 2,
    status: "ready",
    note: "Free OCR #2 — Best open-source accuracy for Hindi/English scans and tables.",
  },
  {
    id: 9,
    engineKey: "surya_ocr",
    displayName: "Surya OCR (Devanagari Fallback)",
    category: "ocr",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 3,
    status: "ready",
    note: "Free OCR #3 — Automatic fallback for messy or skewed Hindi scans.",
  },
  {
    id: 10,
    engineKey: "azure_doc_intel",
    displayName: "Azure Document Intelligence (Paid)",
    category: "ocr",
    costTier: "paid",
    isEnabled: false,
    priorityOrder: 10,
    status: "disabled",
    note: "Switched OFF in $0 free mode.",
  },
];

export const INITIAL_SAMPLE_AUDIT_LOGS: AuditLogEntry[] = [
  {
    id: 1,
    actorName: "System Setup",
    actorRole: "admin",
    action: "SOURCE_DEFAULT_POLICY",
    entityType: "tender_sources",
    entityId: "approved_public_page",
    summary: "Public web source initialized as OFF awaiting written lawyer sign-off.",
    createdAt: "2026-12-25T05:30:00Z",
  },
  {
    id: 2,
    actorName: "System Setup",
    actorRole: "admin",
    action: "COMPLIANCE_DEFAULT_POLICY",
    entityType: "certificates",
    entityId: "all_10_certs",
    summary: "All 10 listed certificates set to UNVERIFIED and MSME set to UNCONFIRMED until documents are uploaded.",
    createdAt: "2026-12-25T05:31:00Z",
  },
];

export const INITIAL_ACTION_CENTER_SAMPLES: {
  closingSoon: ActionCenterSampleItem[];
  blocked: ActionCenterSampleItem[];
  ownerActions: ActionCenterSampleItem[];
} = {
  closingSoon: [
    {
      id: "sample-close-1",
      title: "[SAMPLE DATA] YD100 Desktop Supply — State Education Dept.",
      portalAndRef: "Sample GeM • SAMPLE-GEM-2026-001",
      closingAt: "2026-12-26T11:30:00Z",
      estimatedValueInr: 4_850_000,
      statusLabel: "Under 24h • Reviewing",
      statusTone: "urgent",
      ownerName: "Bid Executive",
      sampleTag: "[SAMPLE DATA]",
    },
    {
      id: "sample-close-2",
      title: "[SAMPLE DATA] YW100 Workstation Batch — PSU Lab",
      portalAndRef: "Sample CPPP • SAMPLE-CPPP-2026-014",
      closingAt: "2026-12-28T09:30:00Z",
      estimatedValueInr: 16_500_000,
      statusLabel: "Under 3d • Qualify",
      statusTone: "urgent",
      ownerName: "Product / Pre-sales",
      sampleTag: "[SAMPLE DATA]",
    },
  ],
  blocked: [
    {
      id: "sample-block-1",
      title: "[SAMPLE DATA] 10 Certificates Currently Marked UNVERIFIED",
      portalAndRef: "Document Vault • ISO 9001/14001/20000-1/27001/45001, BIS, CE, RoHS, UL, BEE",
      closingAt: null,
      estimatedValueInr: null,
      statusLabel: "FIX Required (Rule #4)",
      statusTone: "blocked",
      ownerName: "Bid Manager / Admin",
      sampleTag: "[SAMPLE DATA]",
    },
    {
      id: "sample-block-2",
      title: "[SAMPLE DATA] MSME / Udyam Category Currently UNCONFIRMED",
      portalAndRef: "Company Compliance Profile • Micro / Small / Medium unknown",
      closingAt: null,
      estimatedValueInr: null,
      statusLabel: "FIX Required (MSE Preference)",
      statusTone: "blocked",
      ownerName: "Finance / Admin",
      sampleTag: "[SAMPLE DATA]",
    },
  ],
  ownerActions: [
    {
      id: "sample-act-1",
      title: "[SAMPLE DATA] Paste 3 Supabase Keys into .env.local & Run Phase 1 SQL",
      portalAndRef: "Database Connection • Mumbai ap-south-1",
      closingAt: null,
      estimatedValueInr: null,
      statusLabel: "Setup Step Pending",
      statusTone: "info",
      ownerName: "Admin",
      sampleTag: "[SAMPLE DATA]",
    },
    {
      id: "sample-act-2",
      title: "[SAMPLE DATA] Confirm Source Plug-in Switches in Admin Console",
      portalAndRef: "CSV / PDF / Email ON • Public Pages Locked OFF",
      closingAt: null,
      estimatedValueInr: null,
      statusLabel: "Ready for Review",
      statusTone: "info",
      ownerName: "Admin / Bid Manager",
      sampleTag: "[SAMPLE DATA]",
    },
  ],
};
