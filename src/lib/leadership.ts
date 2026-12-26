import { formatInrLakhCrore } from "./formatters";
import {
  inferRuleProposalFromRejection,
  summarizePostAwardPortfolio,
  type PostAwardContractRecord,
  type PostAwardPortfolioSummary,
} from "./post-award-rejections";
import {
  formatRateWithSampleSize,
  isYurapcSelfBidder,
  type PublishedResultRecord,
} from "./rivals";
import type { UserRole } from "./roles";
import { PIPELINE_STAGES, type PipelineStage } from "./sources";
import {
  INITIAL_COMPANY_PROFILE,
  INITIAL_YURAPC_CERTIFICATES,
  type CertificateRecord,
  type CompanyComplianceRecord,
} from "./vault";

export interface LeadershipTenderInput {
  id: number;
  title: string;
  stage: PipelineStage;
  estimated_value_inr: number | null;
  skip_reason?: string | null;
  is_sample_data?: boolean;
}

export interface StageDistributionItem {
  stage: PipelineStage;
  count: number;
  valueInr: number;
  valueDisplay: string;
}

export interface ReasonCountItem {
  reason: string;
  source: "Lost / Skipped" | "Published Disqualification";
  count: number;
}

export interface DisqualificationThemeItem {
  category: string;
  count: number;
  totalDisqualified: number;
  sharePct: number;
  shareDisplay: string;
  selfAffectedCount: number;
  sampleReasons: string[];
}

export interface LeadershipMetricsSummary {
  totalTenders: number;
  activePipelineCount: number;
  activePipelineValueInr: number;
  activePipelineValueDisplay: string;
  wonCount: number;
  wonValueInr: number;
  wonValueDisplay: string;
  technicalPassSampleSize: number;
  technicalPassCount: number;
  technicalPassRatePct: number | null;
  technicalPassDisplay: string;
  winSampleSize: number;
  winRatePct: number | null;
  winRateDisplay: string;
  stageBreakdown: StageDistributionItem[];
  lossAndSkipReasons: ReasonCountItem[];
  disqualificationThemes: DisqualificationThemeItem[];
  postAwardSummary: PostAwardPortfolioSummary;
  verifiedCertCount: number;
  totalCertCount: number;
  msmeCategory: string;
  includesSampleData: boolean;
}

export function canAccessLeadershipDashboard(role: UserRole): boolean {
  return role === "admin" || role === "leadership";
}

const TERMINAL_STAGES = new Set<PipelineStage>(["Won", "Lost", "Skipped"]);

/**
 * Aggregate executive KPIs strictly formatting every value in INR Lakh/Crore
 * and showing exact sample size `(n = X)` beside every percentage.
 */
export function computeLeadershipMetrics(params: {
  tenders: LeadershipTenderInput[];
  publishedResults: PublishedResultRecord[];
  contracts: PostAwardContractRecord[];
  certificates: CertificateRecord[];
  companyProfile: CompanyComplianceRecord;
}): LeadershipMetricsSummary {
  const { tenders, publishedResults, contracts, certificates, companyProfile } = params;

  const activeTenders = tenders.filter((t) => !TERMINAL_STAGES.has(t.stage));
  const wonTenders = tenders.filter((t) => t.stage === "Won");
  const lostTenders = tenders.filter((t) => t.stage === "Lost");

  const activePipelineValueInr = activeTenders.reduce(
    (sum, t) => sum + Number(t.estimated_value_inr ?? 0),
    0
  );
  const wonValueInr = wonTenders.reduce(
    (sum, t) => sum + Number(t.estimated_value_inr ?? 0),
    0
  );

  // Technical pass rate counts tenders reaching Financial / Won (passed technical evaluation)
  // plus Lost outcomes + self-records from published results when live pipeline history is thin.
  const pipelineTechPassed = tenders.filter((t) =>
    ["Financial", "Won"].includes(t.stage)
  ).length;
  const pipelineTechDecided = tenders.filter((t) =>
    ["Technical", "Financial", "Won", "Lost"].includes(t.stage)
  ).length;

  const selfPublished = publishedResults.filter((r) => isYurapcSelfBidder(r.bidder_name));
  const usePublishedFallback = pipelineTechDecided === 0 && selfPublished.length > 0;

  const technicalPassSampleSize = usePublishedFallback
    ? selfPublished.length
    : pipelineTechDecided;
  const technicalPassCount = usePublishedFallback
    ? selfPublished.filter((r) => r.technical_qualified).length
    : pipelineTechPassed;
  const technicalPassRatePct =
    technicalPassSampleSize > 0
      ? Math.round((technicalPassCount / technicalPassSampleSize) * 1000) / 10
      : null;

  // Win rate across decided bids (`Won` + `Lost`)
  const decidedFromPipeline = wonTenders.length + lostTenders.length;
  const winSampleSize =
    decidedFromPipeline > 0 ? decidedFromPipeline : selfPublished.length;
  const effectiveWins =
    decidedFromPipeline > 0
      ? wonTenders.length
      : selfPublished.filter((r) => r.won_contract).length;
  const winRatePct =
    winSampleSize > 0 ? Math.round((effectiveWins / winSampleSize) * 1000) / 10 : null;

  const stageBreakdown: StageDistributionItem[] = PIPELINE_STAGES.map((stage) => {
    const matches = tenders.filter((t) => t.stage === stage);
    const val = matches.reduce((s, m) => s + Number(m.estimated_value_inr ?? 0), 0);
    return {
      stage,
      count: matches.length,
      valueInr: val,
      valueDisplay: formatInrLakhCrore(val),
    };
  });

  // Collect loss / skip / rejection reasons
  const reasonMap = new Map<string, ReasonCountItem>();
  for (const t of tenders) {
    if ((t.stage === "Lost" || t.stage === "Skipped") && t.skip_reason?.trim()) {
      const key = t.skip_reason.trim();
      const prev = reasonMap.get(key);
      reasonMap.set(key, {
        reason: key,
        source: "Lost / Skipped",
        count: (prev?.count ?? 0) + 1,
      });
    }
  }
  const themeMap = new Map<
    string,
    { count: number; selfAffectedCount: number; sampleReasons: Set<string> }
  >();
  let totalDisqualifiedWithReason = 0;

  for (const r of publishedResults) {
    if (!r.technical_qualified && r.rejection_reason?.trim()) {
      const cleanReason = r.rejection_reason.trim();
      const prev = reasonMap.get(cleanReason);
      reasonMap.set(cleanReason, {
        reason: cleanReason,
        source: "Published Disqualification",
        count: (prev?.count ?? 0) + 1,
      });

      totalDisqualifiedWithReason += 1;
      const inferred = inferRuleProposalFromRejection(cleanReason);
      const bucket = themeMap.get(inferred.category) ?? {
        count: 0,
        selfAffectedCount: 0,
        sampleReasons: new Set<string>(),
      };
      bucket.count += 1;
      if (isYurapcSelfBidder(r.bidder_name)) {
        bucket.selfAffectedCount += 1;
      }
      if (bucket.sampleReasons.size < 2) {
        bucket.sampleReasons.add(cleanReason);
      }
      themeMap.set(inferred.category, bucket);
    }
  }

  const lossAndSkipReasons = Array.from(reasonMap.values()).sort(
    (a, b) => b.count - a.count
  );

  const disqualificationThemes: DisqualificationThemeItem[] = Array.from(
    themeMap.entries()
  )
    .map(([category, info]) => {
      const sharePct =
        totalDisqualifiedWithReason > 0
          ? Math.round((info.count / totalDisqualifiedWithReason) * 1000) / 10
          : 0;
      return {
        category,
        count: info.count,
        totalDisqualified: totalDisqualifiedWithReason,
        sharePct,
        shareDisplay: formatRateWithSampleSize(sharePct, totalDisqualifiedWithReason),
        selfAffectedCount: info.selfAffectedCount,
        sampleReasons: Array.from(info.sampleReasons),
      };
    })
    .sort((a, b) => b.count - a.count);

  const postAwardSummary = summarizePostAwardPortfolio(contracts);
  const verifiedCertCount = certificates.filter(
    (c) => c.verification_status === "VERIFIED"
  ).length;

  const includesSampleData =
    tenders.some((t) => t.is_sample_data) ||
    publishedResults.some((r) => r.is_sample_data) ||
    contracts.some((c) => c.is_sample_data);

  return {
    totalTenders: tenders.length,
    activePipelineCount: activeTenders.length,
    activePipelineValueInr,
    activePipelineValueDisplay: formatInrLakhCrore(activePipelineValueInr),
    wonCount: wonTenders.length,
    wonValueInr,
    wonValueDisplay: formatInrLakhCrore(wonValueInr),
    technicalPassSampleSize,
    technicalPassCount,
    technicalPassRatePct,
    technicalPassDisplay: formatRateWithSampleSize(
      technicalPassRatePct,
      technicalPassSampleSize
    ),
    winSampleSize,
    winRatePct,
    winRateDisplay: formatRateWithSampleSize(winRatePct, winSampleSize),
    stageBreakdown,
    lossAndSkipReasons,
    disqualificationThemes,
    postAwardSummary,
    verifiedCertCount,
    totalCertCount: certificates.length,
    msmeCategory: companyProfile.msme_category,
    includesSampleData,
  };
}

export function getEmptyLeadershipMetrics(): LeadershipMetricsSummary {
  return computeLeadershipMetrics({
    tenders: [],
    publishedResults: [],
    contracts: [],
    certificates: INITIAL_YURAPC_CERTIFICATES,
    companyProfile: INITIAL_COMPANY_PROFILE,
  });
}
