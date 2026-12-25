import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { validateAndApplySourceToggle, type TenderSourceRecord } from "@/lib/sources";

const ToggleSchema = z.object({
  sourceKey: z.string().min(1),
  nextEnabled: z.boolean(),
  legalApproval: z
    .object({
      approvedBy: z.string(),
      approvedAt: z.string(),
      notes: z.string().optional(),
    })
    .optional(),
});

export async function POST(request: Request) {
  const auth = await requireRole(["admin"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = ToggleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data: row, error: fetchErr } = await admin
    .from("tender_sources")
    .select("*")
    .eq("source_key", parsed.data.sourceKey)
    .maybeSingle();

  if (fetchErr || !row) {
    return NextResponse.json({ error: "Tender source not found." }, { status: 404 });
  }

  const domainRecord: TenderSourceRecord = {
    id: row.id,
    sourceKey: row.source_key,
    displayName: row.display_name,
    sourceType: row.source_type,
    isEnabled: row.is_enabled,
    description: row.description,
    legalApprovedBy: row.legal_approved_by,
    legalApprovedAt: row.legal_approved_at,
    legalNotes: row.legal_notes,
    lastRunAt: row.last_run_at,
    lastHealthStatus: row.last_health_status,
    lastErrorMessage: row.last_error_message,
  };

  const validation = validateAndApplySourceToggle(
    domainRecord,
    parsed.data.nextEnabled,
    parsed.data.legalApproval
  );

  if (!validation.allowed || !validation.updatedSource) {
    return NextResponse.json(
      { error: validation.reason ?? "Source update blocked." },
      { status: 400 }
    );
  }

  const updated = validation.updatedSource;
  const { error: updateErr } = await admin
    .from("tender_sources")
    .update({
      is_enabled: updated.isEnabled,
      legal_approved_by: updated.legalApprovedBy,
      legal_approved_at: updated.legalApprovedAt,
      legal_notes: updated.legalNotes,
      last_health_status: updated.lastHealthStatus,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: updated.isEnabled ? "SOURCE_ENABLED" : "SOURCE_DISABLED",
    entity_type: "tender_sources",
    entity_id: updated.sourceKey,
    summary: updated.isEnabled
      ? `Turned ON "${updated.displayName}"${
          updated.legalApprovedBy ? ` (Lawyer sign-off: ${updated.legalApprovedBy})` : ""
        }.`
      : `Turned OFF "${updated.displayName}".`,
    before_data: { is_enabled: row.is_enabled },
    after_data: { is_enabled: updated.isEnabled, legal_approved_by: updated.legalApprovedBy },
  });

  return NextResponse.json({ source: updated });
}
