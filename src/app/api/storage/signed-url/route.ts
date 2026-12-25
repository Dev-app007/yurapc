import { NextResponse } from "next/server";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ALLOWED_BUCKETS = new Set(["compliance-vault", "tender-documents"]);

export async function GET(request: Request) {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const bucket = (searchParams.get("bucket") ?? "").trim();
  const storagePath = (searchParams.get("path") ?? "").trim();

  if (!ALLOWED_BUCKETS.has(bucket) || !storagePath || storagePath.includes("..")) {
    return NextResponse.json({ error: "Invalid bucket or file path." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data, error } = await admin.storage
    .from(bucket)
    .createSignedUrl(storagePath, 60);

  if (error || !data?.signedUrl) {
    return NextResponse.json(
      { error: error?.message || "Document could not be loaded from storage." },
      { status: 404 }
    );
  }

  return NextResponse.json({ ok: true, signedUrl: data.signedUrl });
}
