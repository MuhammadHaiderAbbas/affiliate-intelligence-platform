import type { JobHandler } from "./common.ts";
import { discoveryRun } from "./discovery.ts";
import { researchCollect } from "./research.ts";
import { verificationVerify } from "./verification.ts";
import { scoringScore } from "./scoring.ts";
import { editorialDraft } from "./editorial.ts";
import { qualityCheck } from "./quality.ts";
import { emergencyUnpublish, publishingPublish, publishingRebuild } from "./publishing.ts";
import { monitoringCheckLinks } from "./monitoring.ts";
import { supervisorTick } from "./supervisor.ts";
import { trendScan } from "./trend.ts";

export type { JobContext, JobHandler, JobResult } from "./common.ts";

/** Job type → handler. Anything else in the queue is dead-lettered. */
export const HANDLERS: Record<string, JobHandler> = {
  "supervisor.tick": supervisorTick,
  "discovery.run": discoveryRun,
  "trend.scan": trendScan,
  "research.collect": researchCollect,
  "verification.verify": verificationVerify,
  "scoring.score": scoringScore,
  "editorial.draft": editorialDraft,
  "quality.check": qualityCheck,
  "publishing.publish": publishingPublish,
  "publishing.rebuild": publishingRebuild,
  "emergency.unpublish": emergencyUnpublish,
  "monitoring.check_links": monitoringCheckLinks,
};
