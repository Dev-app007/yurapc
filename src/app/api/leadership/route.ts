import { NextResponse } from "next/server";
import {
  INITIAL_SAMPLE_LEADERSHIP_TENDERS,
  computeLeadershipMetrics,
  type LeadershipTenderInput,
} from "@/lib/leadership";
import {
  INITIAL_SAMPLE_POST_AWARD_CONTRACTS,
  type PostAwardContractRecord,
} from "@/lib/post-award-rejections";
import {
  INITIAL_SAMPLE_PUBLISHED_RESULTS,
  type PublishedResultRecord,
} from "@/lib/rivals";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  INITIAL_COMPANY_PROFILE,
  INITIAL_YURAPC_CERTIFICATES,
  type CertificateRecord,
  type CompanyComplianceRecord,
} from "@/lib/vault";

export async function GET() {
  // Strictly Admin & Leadership ONLY
  const auth = await requireRole(["admin", "leadership"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const [
    { data: tenderRows },
    { data: resultRows, error: resErr },
    { data: contractRows, error: conErr },
    { data: certRows, error: certErr },
    { data: companyRow, error: compErr },
  ] = await Promise.all([
    admin
      .from("tenders")
      .select("id, title, stage, estimated_value_inr, skip_reason, is_sample_data")
      .limit(500),
    admin.from("published_bid_results").select("*").limit(500),
    admin.from("post_award_contracts").select("*").limit(200),
    admin.from("certificates").select("*").limit(50),
    admin.from("company_compliance_profile").select("*").eq("profile_key", "yurapc_default").maybeSingle(),
  ]);

  const missingTables = [resErr, conErr, certErr, compErr].some(
    (e) => e && (e.message.includes("schema cache") || e.message.includes("does not exist"))
  );

  const tenders: LeadershipTenderInput[] =
    tenderRows && tenderRows.length > 0
      ? (tenderRows as LeadershipTenderInput[])
      : INITIAL_SAMPLE_LEADERSHIP_TENDERS;

  const publishedResults: PublishedResultRecord[] =
    !resErr && resultRows && resultRows.length > 0
      ? (resultRows as PublishedResultRecord[])
      : INITIAL_SAMPLE_PUBLISHED_RESULTS;

  const contracts: PostAwardContractRecord[] =
    !conErr && contractRows && contractRows.length > 0
      ? (contractRows as PostAwardContractRecord[])
      : INITIAL_SAMPLE_POST_AWARD_CONTRACTS;

  const certificates: CertificateRecord[] =
    !certErr && certRows && certRows.length > 0
      ? (certRows as CertificateRecord[])
      : INITIAL_YURAPC_CERTIFICATES;

  const companyProfile: CompanyComplianceRecord =
    !compErr && companyRow
      ? (companyRow as CompanyComplianceRecord)
      : INITIAL_COMPANY_PROFILE;

  const metrics = computeLeadershipMetrics({
    tenders,
    publishedResults,
    contracts,
    certificates,
    companyProfile,
  });

  return NextResponse.json({
    ok: true,
    usingFallbackDefaults: missingTables,
    usingSampleTenders: !(tenderRows && tenderRows.length > 0),
    metrics,
  });
}
