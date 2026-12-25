import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_MATCHING_PROFILE,
  type MatchingProfileConfig,
} from "./matching";

const MATCHING_SCREEN_KEY = "matching_profile";
const MATCHING_VIEW_NAME = "YURAPC Default Matching Profile";

/** Load the team's editable matching profile from `saved_views` or return defaults. */
export async function loadMatchingProfile(
  admin: SupabaseClient
): Promise<MatchingProfileConfig> {
  const { data } = await admin
    .from("saved_views")
    .select("filter_state")
    .eq("screen_key", MATCHING_SCREEN_KEY)
    .eq("is_shared_internal", true)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  const raw = data?.filter_state as Partial<MatchingProfileConfig> | null | undefined;
  if (!raw) {
    return DEFAULT_MATCHING_PROFILE;
  }

  return {
    targetCategories: Array.isArray(raw.targetCategories)
      ? raw.targetCategories
      : DEFAULT_MATCHING_PROFILE.targetCategories,
    includeKeywords: Array.isArray(raw.includeKeywords)
      ? raw.includeKeywords
      : DEFAULT_MATCHING_PROFILE.includeKeywords,
    excludeKeywords: Array.isArray(raw.excludeKeywords)
      ? raw.excludeKeywords
      : DEFAULT_MATCHING_PROFILE.excludeKeywords,
    preferredStates: Array.isArray(raw.preferredStates)
      ? raw.preferredStates
      : DEFAULT_MATCHING_PROFILE.preferredStates,
    excludedStates: Array.isArray(raw.excludedStates)
      ? raw.excludedStates
      : DEFAULT_MATCHING_PROFILE.excludedStates,
  };
}

/** Persist the team's editable matching profile in `saved_views` (shared internal config). */
export async function saveMatchingProfile(
  admin: SupabaseClient,
  ownerId: string,
  config: MatchingProfileConfig
): Promise<{ ok: boolean; error?: string }> {
  const { data: existing } = await admin
    .from("saved_views")
    .select("id")
    .eq("screen_key", MATCHING_SCREEN_KEY)
    .eq("is_shared_internal", true)
    .limit(1)
    .maybeSingle();

  if (existing?.id) {
    const { error } = await admin
      .from("saved_views")
      .update({ filter_state: config })
      .eq("id", existing.id);
    return error ? { ok: false, error: error.message } : { ok: true };
  }

  const { error } = await admin.from("saved_views").insert({
    owner_id: ownerId,
    screen_key: MATCHING_SCREEN_KEY,
    view_name: MATCHING_VIEW_NAME,
    is_shared_internal: true,
    filter_state: config,
  });

  return error ? { ok: false, error: error.message } : { ok: true };
}
