import { NextResponse } from "next/server";
import { computeBufferSha256 } from "@/lib/intake-service";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { validateCertificateVerificationInput } from "@/lib/vault";

const VAULT_BUCKET = "compliance-vault";

async function ensurePrivateVaultBucket(admin: NonNullable<ReturnType<typeof createSupabaseAdminClient>>) {
  const { data: buckets } = await admin.storage.listBuckets();
  if (!(buckets ?? []).some((b) => b.name === VAULT_BUCKET)) {
    await admin.storage.createBucket(VAULT_BUCKET, {
      public: false,
      fileSizeLimit: 25 * 1024 * 1024,
    });
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "bid_manager", "finance", "leadership"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const formData = await request.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json({ error: "Expected multipart certificate upload." }, { status: 400 });
  }

  const certCode = String(formData.get("certCode") ?? "").trim();
  const certificateNumber = String(formData.get("certificateNumber") ?? "").trim();
  const issuingBody = String(formData.get("issuingBody") ?? "").trim();
  const expiresAtRaw = String(formData.get("expiresAt") ?? "").trim();
  const file = formData.get("file");

  const validation = validateCertificateVerificationInput({
    certificateNumber,
    expiresAt: expiresAtRaw,
    issuingBody,
    hasFile: file instanceof File && file.size > 0,
  });

  if (!validation.valid || !validation.expiryIso) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data: existingCert, error: findErr } = await admin
    .from("certificates")
    .select("id, cert_code, cert_name, verification_status")
    .eq("cert_code", certCode)
    .maybeSingle();

  if (findErr?.message.includes("schema cache")) {
    return NextResponse.json(
      {
        error:
          "Please run the Phase 2 SQL setup files in Supabase SQL Editor first so certificates can be saved.",
      },
      { status: 400 }
    );
  }

  if (findErr || !existingCert) {
    return NextResponse.json({ error: "Certificate record not found." }, { status: 404 });
  }

  const uploadedFile = file as File;
  const bytes = new Uint8Array(await uploadedFile.arrayBuffer());
  const sha256 = computeBufferSha256(bytes);
  const safeName = uploadedFile.name.replace(/[^A-Za-z0-9._-]/g, "_");
  const storagePath = `certs/${certCode}/${sha256.slice(0, 12)}-${safeName}`;

  await ensurePrivateVaultBucket(admin);
  const { error: uploadErr } = await admin.storage
    .from(VAULT_BUCKET)
    .upload(storagePath, bytes, {
      contentType: uploadedFile.type || "application/pdf",
      upsert: true,
    });

  if (uploadErr) {
    return NextResponse.json({ error: uploadErr.message }, { status: 500 });
  }

  const nowIso = new Date().toISOString();
  const { data: updated, error: updateErr } = await admin
    .from("certificates")
    .update({
      verification_status: "VERIFIED",
      certificate_number: certificateNumber,
      issuing_body: issuingBody || null,
      expires_at: validation.expiryIso,
      document_file_name: uploadedFile.name,
      document_storage_path: storagePath,
      document_sha256: sha256,
      verified_by: auth.profile.userId,
      verified_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", existingCert.id)
    .select("*")
    .single();

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "CERTIFICATE_VERIFIED",
    entity_type: "certificates",
    entity_id: certCode,
    summary: `Verified ${existingCert.cert_name} (#${certificateNumber}, expires ${expiresAtRaw}).`,
    after_data: {
      certificate_number: certificateNumber,
      expires_at: validation.expiryIso,
      document_sha256: sha256,
    },
  });

  return NextResponse.json({ certificate: updated });
}
