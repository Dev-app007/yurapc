import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildZipArchive,
  generateAutoFilledAnnexures,
  scanTechnicalPackForPriceLeaks,
  type BidChecklistItem,
  type ZipFileEntry,
} from "@/lib/bid-pack";
import { formatIstDateTime } from "@/lib/formatters";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  INITIAL_COMPANY_PROFILE,
  INITIAL_YURAPC_CERTIFICATES,
  INITIAL_YURAPC_PRODUCTS,
  type CertificateRecord,
  type CompanyComplianceRecord,
  type ProductRecord,
} from "@/lib/vault";

const ExportZipSchema = z.object({
  tenderId: z.number().int().positive().nullable().optional(),
  portalName: z.string().default("GeM"),
  bidNumber: z.string().default("BID-PACK"),
  tenderTitle: z.string().default("YURAPC Bid Submission Pack"),
  buyerName: z.string().default("Government Buyer"),
  packetMode: z.enum(["two_packet", "single_packet"]).default("two_packet"),
  packType: z.enum(["technical", "combined"]).default("technical"),
  matchedModelCode: z.string().default("YD100-TWR-INTEL"),
  checklist: z.array(z.any()).min(1),
});

export async function POST(request: Request) {
  const auth = await requireRole([
    "admin",
    "leadership",
    "bid_manager",
    "bid_executive",
    "product_presales",
  ]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = ExportZipSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid ZIP export payload." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const {
    tenderId,
    portalName,
    bidNumber,
    tenderTitle,
    buyerName,
    packetMode,
    packType,
    matchedModelCode,
  } = parsed.data;
  const items = parsed.data.checklist as BidChecklistItem[];

  const [{ data: companyRow }, { data: certRows }, { data: prodRows }] = await Promise.all([
    admin.from("company_compliance_profile").select("*").eq("profile_key", "yurapc_default").maybeSingle(),
    admin.from("certificates").select("*").order("id"),
    admin.from("products").select("*").order("id"),
  ]);

  const companyProfile = (companyRow as CompanyComplianceRecord | null) ?? INITIAL_COMPANY_PROFILE;
  const certificates =
    certRows && certRows.length > 0 ? (certRows as CertificateRecord[]) : INITIAL_YURAPC_CERTIFICATES;
  const products =
    prodRows && prodRows.length > 0 ? (prodRows as ProductRecord[]) : INITIAL_YURAPC_PRODUCTS;

  const annexures = generateAutoFilledAnnexures({
    portalName,
    bidNumber,
    tenderTitle,
    buyerName,
    matchedModelCode,
    companyProfile,
    certificates,
    products,
  });

  // Strict Two-Packet Price-Leak Check BEFORE building Technical ZIP
  const scan = scanTechnicalPackForPriceLeaks({
    packetMode: packType === "technical" ? packetMode : "single_packet",
    items,
    annexures: annexures.map((a) => ({ fileName: a.fileName, content: a.content })),
  });

  const safeRef = bidNumber.replace(/[^A-Za-z0-9._-]/g, "_");
  const zipFileName = `YURAPC-${safeRef}-${packType.toUpperCase()}-PACK.zip`;

  if (scan.blocked) {
    if (tenderId) {
      await admin
        .from("bid_pack_exports")
        .insert({
          tender_id: tenderId,
          pack_type: packType,
          price_leak_scan_passed: false,
          blocked_reason: scan.summary,
          file_name: zipFileName,
          file_sha256: null,
          exported_by: auth.profile.userId,
        })
        .then(() => {});
    }

    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: "BID_PACK_BLOCKED_PRICE_LEAK",
      entity_type: "bid_pack_exports",
      entity_id: tenderId ? `tender:${tenderId}` : zipFileName,
      summary: scan.summary,
      after_data: { findingsCount: scan.findings.length },
    });

    return NextResponse.json(
      {
        error: scan.summary,
        blocked: true,
        scan,
      },
      { status: 422 }
    );
  }

  const includedItems =
    packType === "technical" ? items.filter((i) => i.packetType === "technical") : items;

  const summaryDoc = [
    `BIDCOMMAND FINAL SUBMISSION PACK SUMMARY`,
    `======================================`,
    `Generated (IST)  : ${formatIstDateTime(new Date().toISOString())}`,
    `Prepared By      : ${auth.profile.fullName} (${auth.profile.role})`,
    `Tender           : ${portalName} | ${bidNumber}`,
    `Title            : ${tenderTitle}`,
    `Packet Type      : ${packType.toUpperCase()} (${packetMode})`,
    `Model            : ${matchedModelCode}`,
    `Price-Leak Scan  : PASSED (0 financial leaks in technical docs)`,
    ``,
    `PORTAL HANDOFF REMINDER (RULE #1):`,
    `BidCommand NEVER stores DSCs, OTPs, or portal passwords.`,
    `Please verify every PDF page, apply your valid DSC on ${portalName}, and upload manually.`,
    ``,
    `Checklist Items Included (${includedItems.length}):`,
    ...includedItems.map(
      (i, idx) => `  ${idx + 1}. [${i.status}] (${i.packetType.toUpperCase()}) ${i.title}`
    ),
  ].join("\n");

  const entries: ZipFileEntry[] = [
    { name: "00-Pack-Summary-and-Rule1-Reminder.txt", content: summaryDoc },
    ...annexures.map((a) => ({ name: `annexures/${a.fileName}`, content: a.content })),
    ...includedItems.map((item, idx) => ({
      name: `documents/${String(idx + 1).padStart(2, "0")}-${(
        item.attachmentName || `${item.id}.txt`
      ).replace(/[^A-Za-z0-9._-]/g, "_")}`,
      content: `${item.title}\nPacket: ${item.packetType}\nStatus: ${item.status}\n\n${item.documentText}`,
    })),
  ];

  const { bytes, sha256 } = buildZipArchive(entries);

  if (tenderId) {
    await admin
      .from("bid_pack_exports")
      .insert({
        tender_id: tenderId,
        pack_type: packType,
        price_leak_scan_passed: true,
        file_name: zipFileName,
        file_sha256: sha256,
        exported_by: auth.profile.userId,
      })
      .then(() => {});
    await admin
      .from("bid_workspaces")
      .upsert(
        {
          tender_id: tenderId,
          packet_mode: packetMode,
          matched_model_code: matchedModelCode,
          portal_submission_status: "PACK_GENERATED",
          checklist_json: items,
          last_pack_sha256: sha256,
          last_price_leak_blocked: false,
          updated_by: auth.profile.userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "tender_id" }
      )
      .then(() => {});
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "BID_PACK_ZIP_EXPORTED",
    entity_type: "bid_pack_exports",
    entity_id: zipFileName,
    summary: `Built ${packType.toUpperCase()} ZIP Pack (${entries.length} files, SHA-256: ${sha256.slice(0, 12)}...). Price-leak scan passed.`,
  });

  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${zipFileName}"`,
      "X-BidCommand-Pack-Sha256": sha256,
    },
  });
}
