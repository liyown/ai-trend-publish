import { z } from "zod";
import type { JsonValue } from "./json.ts";
import { PublicationLayoutMode, WritingStyleMode } from "./publishing.ts";
import {
  ContentStrategyId,
  EmptySignalPolicy,
  SourceFeedType,
  SourceKind,
  SourceTimeRange,
} from "./workspace.ts";

export const idParam = z.string().trim().min(1).max(200);
const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .max(4000)
  .refine((value) => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "仅支持 http:// 或 https:// 链接");
const revision = z.number().int().positive();
const jsonValue: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValue),
    z.record(z.string(), jsonValue),
  ]),
);
const settings = z.record(z.string().min(1).max(120), jsonValue);

export const publicationLayoutSchema = z
  .object({
    mode: z.enum([
      PublicationLayoutMode.Inherit,
      PublicationLayoutMode.Adaptive,
      PublicationLayoutMode.Template,
    ]),
    prompt: z.string().trim().max(4_000).optional(),
    templateId: idParam.optional(),
    templateVersionId: idParam.optional(),
  })
  .superRefine((value, context) => {
    if (value.prompt) {
      context.addIssue({
        code: "custom",
        path: ["prompt"],
        message: "运行时排版提示词已停用，请制作并选择固定模板版本",
      });
    }
    if (value.mode === PublicationLayoutMode.Template && !value.templateId) {
      context.addIssue({
        code: "custom",
        path: ["templateId"],
        message: "请选择排版模板",
      });
    }
  });

export const writingStyleSelectionSchema = z
  .object({
    mode: z.enum([WritingStyleMode.Inherit, WritingStyleMode.None, WritingStyleMode.Style]),
    styleId: idParam.optional(),
  })
  .superRefine((value, context) => {
    if (value.mode === WritingStyleMode.Style && !value.styleId) {
      context.addIssue({
        code: "custom",
        path: ["styleId"],
        message: "请选择写作风格",
      });
    }
  });

export const writingStyleSampleSchema = z.object({
  title: z.string().trim().max(200).optional(),
  text: z.string().trim().min(1).max(8_000),
});

export const saveWritingStyleSchema = z.object({
  revision: revision.optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  enabled: z.boolean().default(true),
  channel: idParam.optional(),
  rules: z.object({
    register: z.enum(["formal", "editorial", "conversational", "sharp"]),
    sentenceRhythm: z.enum(["short", "balanced", "long"]),
    structure: z.enum(["narrative", "scannable-sections", "bullet-cards", "step-by-step"]),
    emojiDensity: z.enum(["none", "light", "moderate"]),
    lengthTarget: z.enum(["short", "medium", "long"]),
    titlePattern: z.string().trim().min(1).max(200),
    guidance: z.string().trim().max(2_000).optional(),
  }),
  samples: z.array(writingStyleSampleSchema).max(5).optional(),
});

export const extractWritingStyleSchema = z.object({
  samples: z.array(writingStyleSampleSchema).min(1).max(5),
  channel: idParam.optional(),
});

const destinationSelectionSchema = z.object({
  accountId: idParam,
  publicationType: idParam,
  layout: publicationLayoutSchema.optional(),
  writingStyle: writingStyleSelectionSchema.optional(),
  options: settings.optional(),
});

export const saveConnectionSchema = z.object({
  id: idParam.optional(),
  revision: revision.optional(),
  connectorId: idParam,
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  settings,
  credentials: settings.default({}),
  clearCredentials: z.array(z.string().min(1).max(120)).max(50).default([]),
  overrides: z
    .object({
      headers: z.record(z.string(), z.string()).optional(),
      query: z.record(z.string(), z.string()).optional(),
      body: z.record(z.string(), jsonValue).optional(),
    })
    .optional(),
});

export const saveIdentitySchema = z.object({
  revision: revision.optional(),
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean(),
  positioning: z.string().trim().min(1).max(1000),
  audience: z.string().trim().min(1).max(1000),
  tone: z.string().trim().min(1).max(500),
  forbiddenTopics: z.array(z.string().trim().min(1).max(300)).max(50).default([]),
});

export const saveKnowledgeBaseSchema = z.object({
  revision: revision.optional(),
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean(),
  documents: z
    .array(
      z.object({
        id: idParam.optional(),
        title: z.string().trim().min(1).max(500),
        content: z.string().trim().min(1).max(2_000_000),
        fileName: z.string().trim().max(500).optional(),
        mediaType: z.string().trim().max(200).optional(),
      }),
    )
    .max(200),
});

const sourceTimeRangeSchema = z.enum([
  SourceTimeRange.Day,
  SourceTimeRange.ThreeDays,
  SourceTimeRange.Week,
  SourceTimeRange.Month,
  SourceTimeRange.All,
]);

const sourceFiltersSchema = z.object({
  includeKeywords: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  excludeKeywords: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  minScore: z.number().min(0).max(1_000_000).optional(),
  timeRange: sourceTimeRangeSchema.optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

const sourceTagSchema = z.string().trim().min(1).max(60);

const saveSourceBaseSchema = z.object({
  revision: revision.optional(),
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  tags: z.array(sourceTagSchema).max(20).default([]),
  priorityWeight: z.number().min(0.1).max(5).default(1),
  filters: sourceFiltersSchema.optional(),
});

const rssSourceConfigSchema = z.object({
  url: httpUrlSchema,
});

const siteMonitorSourceConfigSchema = z.object({
  url: httpUrlSchema,
  linkPattern: z.string().trim().max(500).optional(),
  useExtension: z.boolean().optional(),
});

const feedSourceConfigSchema = z
  .object({
    provider: z.enum([
      SourceFeedType.Rsshub,
      SourceFeedType.GithubTrending,
      SourceFeedType.HfPapers,
      SourceFeedType.HnTop,
      SourceFeedType.Reddit,
      SourceFeedType.ProductHunt,
      SourceFeedType.CnHotlist,
    ]),
    githubLanguage: z.string().trim().max(60).optional(),
    githubSince: z.enum(["daily", "weekly", "monthly"]).optional(),
    hfDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式需为 YYYY-MM-DD")
      .optional()
      .or(z.literal("").transform(() => undefined)),
    hnCategory: z.enum(["front_page", "show_hn", "ask_hn"]).optional(),
    redditSubreddit: z.string().trim().max(100).optional(),
    redditSort: z.enum(["hot", "top", "new", "rising"]).optional(),
    cnPlatform: z.enum(["v2ex", "36kr", "sspai", "ithome", "ifanr", "huxiu"]).optional(),
    rsshubRoute: z.string().trim().max(1000).optional(),
    rsshubConnectionId: idParam.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.provider === SourceFeedType.Reddit && !value.redditSubreddit?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["redditSubreddit"],
        message: "请填写 Reddit 子版块名称（如 LocalLLaMA）",
      });
    }
    if (value.provider === SourceFeedType.Rsshub && !value.rsshubRoute?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["rsshubRoute"],
        message: "请填写 RSSHub 路由（如 /github/trending/daily/any）",
      });
    }
  });

const searchSourceConfigSchema = z.object({
  query: z.string().trim().min(1).max(1000),
  language: z.string().trim().max(20).optional(),
  includeDomains: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  excludeDomains: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  preferredConnectionId: idParam.optional(),
});

const mediaChannelSourceConfigSchema = z.object({
  platform: z.enum(["youtube-channel", "bilibili-up", "podcast-rss"]),
  target: z.string().trim().min(1).max(2000),
});

const urlSourceConfigSchema = z.object({
  url: httpUrlSchema,
  useExtension: z.boolean().optional(),
});

const customApiSourceConfigSchema = z.object({
  url: httpUrlSchema,
  method: z.enum(["GET", "POST"]).default("GET"),
  headers: z.record(z.string().min(1).max(120), z.string().max(2000)).optional(),
  body: jsonValue.optional(),
  itemsPath: z.string().trim().max(300).optional(),
  titleField: z.string().trim().min(1).max(200),
  urlField: z.string().trim().min(1).max(200),
  summaryField: z.string().trim().max(200).optional(),
  publishedAtField: z.string().trim().max(200).optional(),
  scoreField: z.string().trim().max(200).optional(),
  authorField: z.string().trim().max(200).optional(),
});

const webhookSourceConfigSchema = z.object({
  ingestToken: z.string().trim().min(8).max(200).optional(),
  description: z.string().trim().max(500).optional(),
});

export const saveSourceSchema = z.discriminatedUnion("kind", [
  saveSourceBaseSchema.extend({
    kind: z.literal(SourceKind.Rss),
    config: rssSourceConfigSchema,
  }),
  saveSourceBaseSchema.extend({
    kind: z.literal(SourceKind.SiteMonitor),
    config: siteMonitorSourceConfigSchema,
  }),
  saveSourceBaseSchema.extend({
    kind: z.literal(SourceKind.Feed),
    config: feedSourceConfigSchema,
  }),
  saveSourceBaseSchema.extend({
    kind: z.literal(SourceKind.Search),
    config: searchSourceConfigSchema,
  }),
  saveSourceBaseSchema.extend({
    kind: z.literal(SourceKind.MediaChannel),
    config: mediaChannelSourceConfigSchema,
  }),
  saveSourceBaseSchema.extend({
    kind: z.literal(SourceKind.Url),
    config: urlSourceConfigSchema,
  }),
  saveSourceBaseSchema.extend({
    kind: z.literal(SourceKind.CustomApi),
    config: customApiSourceConfigSchema,
  }),
  saveSourceBaseSchema.extend({
    kind: z.literal(SourceKind.Webhook),
    config: webhookSourceConfigSchema,
  }),
]);

export const probeSourceSchema = z.object({
  input: z.string().trim().min(1).max(4000),
});

export const ingestWebhookSignalItemSchema = z.object({
  title: z.string().trim().min(1).max(500),
  url: httpUrlSchema,
  snippet: z.string().trim().max(4000).optional(),
  content: z.string().trim().max(200_000).optional(),
  author: z.string().trim().max(200).optional(),
  publishedAt: z.string().trim().max(100).optional(),
  score: z.number().finite().optional(),
  mediaType: z.enum(["webpage", "document", "video", "audio"]).optional(),
});

export const ingestWebhookPayloadSchema = z.union([
  ingestWebhookSignalItemSchema,
  z.object({
    items: z.array(ingestWebhookSignalItemSchema).min(1).max(100),
  }),
]);

export const importOpmlSchema = z.object({
  opml: z.string().trim().min(1).max(2_000_000),
  tags: z.array(sourceTagSchema).max(20).default([]),
});

export const applySourcePackSchema = z.object({
  packId: idParam,
});

export const saveContentPlanSchema = z
  .object({
    revision: revision.optional(),
    name: z.string().trim().min(1).max(120),
    enabled: z.boolean(),
    identityId: idParam,
    knowledgeBaseIds: z.array(idParam).max(50).default([]),
    sourceIds: z.array(idParam).max(100).default([]),
    sourceTags: z.array(sourceTagSchema).max(30).default([]),
    emptySignalPolicy: z
      .enum([EmptySignalPolicy.Skip, EmptySignalPolicy.Force])
      .default(EmptySignalPolicy.Skip),
    connections: z.record(z.string().min(1).max(80), idParam),
    agent: z
      .object({
        modelConnectionId: idParam,
        strategyId: z.enum([
          ContentStrategyId.DailyBrief,
          ContentStrategyId.DeepAnalysis,
          ContentStrategyId.PracticalGuide,
        ]),
        toolConnectionIds: z.array(idParam).max(50).default([]),
        allowAdHocSearch: z.boolean().default(true),
        budget: z
          .object({
            maxTurns: z.number().int().min(1).max(100).optional(),
          })
          .optional(),
      })
      .optional(),
    publishing: z
      .object({
        destinations: z.array(destinationSelectionSchema).max(50),
      })
      .default({ destinations: [] }),
  })
  .superRefine((value, context) => {
    const keys = value.publishing.destinations.map(
      (destination) => `${destination.accountId}:${destination.publicationType}`,
    );
    if (new Set(keys).size !== keys.length) {
      context.addIssue({
        code: "custom",
        path: ["publishing", "destinations"],
        message: "同一账号的发布类型不能重复添加",
      });
    }
  });

export const saveChannelAccountSchema = z.object({
  revision: revision.optional(),
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  channel: idParam,
  connectorId: idParam,
  settings,
  credentials: settings.optional(),
  clearCredentials: z.array(idParam).max(50).optional(),
  publisher: z
    .object({
      toolConnectionIds: z.array(idParam).max(20).default([]),
      layouts: z.record(idParam, publicationLayoutSchema).optional(),
      writingStyles: z.record(idParam, writingStyleSelectionSchema).optional(),
    })
    .optional(),
});

export const testChannelAccountSchema = saveChannelAccountSchema.extend({
  accountId: idParam.optional(),
});

export const saveAutomationSchema = z.object({
  revision: revision.optional(),
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean(),
  contentPlanId: idParam,
  instructions: z.string().trim().max(4000).optional(),
  keywords: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  trigger: z.discriminatedUnion("type", [
    z.object({ type: z.literal("manual") }),
    z.object({
      type: z.literal("schedule"),
      cron: z.string().trim().min(1).max(120),
      timezone: z.string().trim().min(1).max(120),
    }),
    z.object({
      type: z.literal("hotspot"),
      query: z.string().trim().min(1).max(500),
      intervalMinutes: z.number().int().min(5).max(10_080),
    }),
    z.object({ type: z.literal("api"), tokenName: z.string().trim().max(120).optional() }),
  ]),
});

export const runAutomationSchema = z.object({
  requestedTopic: z.string().trim().min(1).max(500).optional(),
});

export const generateArticleSchema = z.object({
  planId: idParam,
  requestedTopic: z.string().trim().min(1).max(500).optional(),
});

export const publishContentSchema = z
  .object({
    packageId: idParam,
    destinations: z.array(destinationSelectionSchema).min(1).max(50),
  })
  .superRefine((value, context) => {
    const keys = value.destinations.map(
      (destination) => `${destination.accountId}:${destination.publicationType}`,
    );
    if (new Set(keys).size !== keys.length) {
      context.addIssue({
        code: "custom",
        path: ["destinations"],
        message: "同一账号的发布类型不能重复添加",
      });
    }
  });

export const objectIdParam = z.object({ id: idParam });
export const jobIdParam = z.object({ jobId: idParam });

const uniqueScheduleDestinations = (
  value: { destinations: Array<{ accountId: string; publicationType: string }> },
  context: z.RefinementCtx,
) => {
  const keys = value.destinations.map(
    (destination) => `${destination.accountId}:${destination.publicationType}`,
  );
  if (new Set(keys).size !== keys.length) {
    context.addIssue({
      code: "custom",
      path: ["destinations"],
      message: "同一账号的发布类型不能重复添加",
    });
  }
};

export const savePublicationScheduleSchema = z
  .object({
    revision: revision.optional(),
    name: z.string().trim().min(1).max(120).optional(),
    packageId: idParam,
    destinations: z.array(destinationSelectionSchema).min(1).max(50),
    scheduledFor: z.string().datetime({ offset: true }),
    requireApproval: z.boolean().default(true),
    note: z.string().trim().max(1000).optional(),
  })
  .superRefine(uniqueScheduleDestinations);

export const updatePublicationScheduleSchema = z
  .object({
    revision: revision.optional(),
    name: z.string().trim().min(1).max(120).optional(),
    destinations: z.array(destinationSelectionSchema).min(1).max(50).optional(),
    scheduledFor: z.string().datetime({ offset: true }).optional(),
    requireApproval: z.boolean().optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .superRefine((value, context) => {
    if (value.destinations)
      uniqueScheduleDestinations({ destinations: value.destinations }, context);
  });

export const decidePublicationScheduleSchema = z.object({
  revision: revision.optional(),
  comment: z.string().trim().max(1000).optional(),
});

export const cancelPublicationScheduleSchema = z.object({
  revision: revision.optional(),
});

const queryPage = z
  .union([z.string(), z.number()])
  .transform((value) => Number(value))
  .pipe(z.number().int().min(1))
  .default(1);
const queryPageSize = z
  .union([z.string(), z.number()])
  .transform((value) => Number(value))
  .pipe(z.number().int().min(1).max(100))
  .default(20);

export const channelTemplateQuerySchema = z.object({
  channel: idParam,
  publicationType: idParam,
  page: queryPage,
  pageSize: queryPageSize,
});

export const activateChannelTemplateSchema = z.object({ revision });

export const channelTemplateVersionParam = z.object({
  id: idParam,
  versionId: idParam,
});

const chatId = z.string().trim().min(1).max(300);
export const chatProfileParamSchema = z.object({ profileId: chatId });
export const chatSessionParamSchema = z.object({ sessionId: chatId });
export const chatArtifactParamSchema = z.object({ sessionId: chatId, artifactId: chatId });
export const chatTurnParamSchema = z.object({ sessionId: chatId, turnId: chatId });

export const createChatSessionSchema = z.object({
  profileId: chatId,
  context: z.record(z.string(), z.unknown()).default({}),
});

export const chatTurnInputSchema = z
  .object({
    clientTurnId: chatId,
    message: z.string().max(20_000).optional(),
    answers: z
      .array(
        z.object({
          questionId: chatId,
          selectedOptionIds: z.array(chatId).max(12).optional(),
          text: z.string().max(10_000).optional(),
          urls: z.array(z.string().url().max(4_000)).max(10).optional(),
          confirmed: z.boolean().optional(),
          skipped: z.boolean().optional(),
        }),
      )
      .max(3)
      .optional(),
  })
  .refine((value) => Boolean(value.message?.trim() || value.answers?.length), {
    message: "请输入消息或回答问题",
  });

export const previewChatArtifactSchema = z.object({ contentPackageId: chatId });

export const confirmChatArtifactSchema = z.object({
  receipt: z.string().min(1).max(20_000),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  templateId: chatId.optional(),
  revision: revision.optional(),
});

export const chatTimelineQuerySchema = z.object({
  beforeSequence: z.string().optional(),
  afterSequence: z.string().optional(),
  limit: z.string().optional(),
});

export const runActivitiesQuerySchema = z.object({
  afterSequence: z.string().optional(),
  sessionId: z.string().optional(),
});
