import { NextResponse } from "next/server";
import { z } from "zod";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const CreateViewSchema = z.object({
  screenKey: z.string().min(1),
  viewName: z.string().min(2).max(80),
  isSharedInternal: z.boolean().optional(),
  filterState: z.record(z.string(), z.unknown()),
});

export async function GET(request: Request) {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const screenKey = searchParams.get("screenKey") || "tenders_pipeline";

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data, error } = await admin
    .from("saved_views")
    .select("id, screen_key, view_name, is_shared_internal, filter_state, owner_id, created_at")
    .eq("screen_key", screenKey)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const visibleViews = (data ?? []).filter(
    (v) => v.owner_id === auth.profile.userId || v.is_shared_internal
  );

  return NextResponse.json({ views: visibleViews });
}

export async function POST(request: Request) {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = CreateViewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please enter a valid saved view name (at least 2 characters)." },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data, error } = await admin
    .from("saved_views")
    .insert({
      owner_id: auth.profile.userId,
      screen_key: parsed.data.screenKey,
      view_name: parsed.data.viewName.trim(),
      is_shared_internal: Boolean(parsed.data.isSharedInternal ?? true),
      filter_state: parsed.data.filterState,
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ view: data });
}

export async function DELETE(request: Request) {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const id = Number(searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Invalid saved view ID." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { error } = await admin
    .from("saved_views")
    .delete()
    .eq("id", id)
    .eq("owner_id", auth.profile.userId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
