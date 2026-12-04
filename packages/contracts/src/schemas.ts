import { z } from "zod";
import type { JsonValue } from "./json.ts";
import { PublicationLayoutMode, WritingStyleMode } from "./publishing.ts";
import { ContentStrategyId, SourceFeedType, SourceTimeRange } from "./workspace.ts";

export const idParam = z.string().trim().min(1).max(200);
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

const sourceItemBaseSchema = z.object({
  id: idParam.optional(),
  title: z.string().trim().max(500).optional(),
  enabled: z.boolean().default(true),
});

const sourceTimeRangeSchema = z.enum([
  SourceTimeRange.Day,
  SourceTimeRange.ThreeDays,
  SourceTimeRange.Week,
  SourceTimeRange.Month,
  SourceTimeRange.All,
]);

const sourceFeedTypeSchema = z.enum([
  SourceFeedType.Rss,
  SourceFeedType.Rsshub,
  SourceFeedType.GithubTrending,
  SourceFeedType.HfPapers,
  SourceFeedType.HnTop,
  SourceFeedType.Reddit,
  SourceFeedType.ProductHunt,
  SourceFeedType.CnHotlist,
]);

export const sourceItemSchema = z.discriminatedUnion("kind", [
  sourceItemBaseSchema.extend({
    kind: z.literal("url"),
    url: z.string().url().max(4000),
    preferredFetcher: z.string().trim().max(80).optional(),
  }),
  sourceItemBaseSchema.extend({
    kind: z.literal("query"),
    query: z.string().trim().min(1).max(1000),
    timeRange: sourceTimeRangeSchema.optional(),
    language: z.string().trim().max(20).optional(),
    includeDomains: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  }),
  sourceItemBaseSchema.extend({
    kind: z.literal("feed"),
    feedType: sourceFeedTypeSchema,
    target: z.string().trim().max(2000).default(""),
    limit: z.number().int().min(1).max(50).optional(),
    timeRange: sourceTimeRangeSchema.optional(),
  }),
]);

export const saveSourceCollectionSchema = z.object({
  revision: revision.optional(),
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean(),
  sources: z.array(sourceItemSchema).min(1).max(500),
});

export const saveContentPlanSchema = z
  .object({
    revision: revision.optional(),
    name: z.string().trim().min(1).max(120),
    enabled: z.boolean(),
    identityId: idParam,
    knowledgeBaseIds: z.array(idParam).max(50).default([]),
    sourceCollectionIds: z.array(idParam).max(50),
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
        budget: z
          .object({
            maxTurns: z.number().int().min(1).max(100).optional(),
          })
          .optional(),
      })
      .optional(),
    researchConnections: z
      .object({
        search: z.array(idParam).max(20),
        fetch: z.array(idParam).max(20),
        feed: z.array(idParam).max(20).optional(),
      })
      .refine(
        (value) =>
          new Set(value.search).size === value.search.length &&
          new Set(value.fetch).size === value.fetch.length &&
          (!value.feed || new Set(value.feed).size === value.feed.length),
        { message: "同一种研究连接不能重复添加" },
      )
      .default({ search: [], fetch: [] }),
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

export const channelTemplateQuerySchema = z.object({
  channel: idParam,
  publicationType: idParam,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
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
  context: z.record(z.unknown()).default({}),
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
