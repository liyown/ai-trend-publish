import { expect, test } from "vitest";
import type { InteractiveChatTool } from "#agent";
import type { ConnectorClientResolver, ConnectorManager } from "#connectors";
import {
  CHATBOT_PROTOCOL_VERSION,
  ChannelId,
  ChannelTemplateSourceKind,
  ChatArtifactStatus,
  ChatSessionStatus,
  WorkspaceKind,
  type ChannelPublicationTemplate,
  type ChatArtifact,
  type ChatSession,
  type JsonValue,
} from "@trendpublish/contracts";
import type { WorkspaceRepository } from "#workspace";
import {
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_DSL_SCHEMA,
  WEIXIN_LAYOUT_ID_PATTERN,
  WEIXIN_LAYOUT_SCHEMA_VERSION,
  WEIXIN_LAYOUT_SPEC_EXAMPLE,
  WEIXIN_LAYOUT_TEMPLATE_KIND,
} from "#publishing";
import {
  WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
  WeixinTemplateOutputMode,
  createWeixinTemplateChatbotProfile,
  weixinPreviewProgressForTask,
} from "./weixin-template-chatbot-profile.ts";

test("weixin preview progress maps actual ReAct tasks to user-facing stages", () => {
  expect(
    weixinPreviewProgressForTask("task.started", "weixin-preparation-agent/agent/turn/1"),
  ).toMatchObject({ stage: "planning", label: "正在分析文章并规划微信排版" });
  expect(
    weixinPreviewProgressForTask(
      "task.started",
      "weixin-preparation-agent/agent/tool/2/1-render_weixin_template",
    ),
  ).toMatchObject({ stage: "rendering_dsl", label: "正在校验并编译固定 DSL 布局" });
  expect(weixinPreviewProgressForTask("task.succeeded", "agent/turn/1")).toBeNull();
});

test("weixin template prompt defines a closed Turn without embedding the DSL payload", () => {
  const profile = createProfile(emptyWorkspace());
  const prompt = profile.systemPrompt(chatSession());

  expect(prompt).toContain("每轮只能以以下一种真实结果结束");
  expect(prompt).toContain("template_output_mode");
  expect(prompt).toContain("prompt_only");
  expect(prompt).toContain("prompt_with_dsl");
  expect(prompt).toContain("同模式修订直接生成新候选");
  expect(prompt).not.toContain(WEIXIN_LAYOUT_SCHEMA_VERSION);
  expect(prompt).not.toContain("#202124");
});

test("weixin template tools inspect only artifacts owned by the current session", async () => {
  const session = chatSession({ currentArtifactId: "artifact-1" });
  const artifact = templateArtifact(session.id, "artifact-1");
  const profile = createProfile(emptyWorkspace());
  const tools = await profile.tools(session, {
    getArtifact: async (id) => (id === artifact.id ? artifact : null),
  });
  const inspect = requiredTool(tools, "inspect_template_candidate");
  const result = await inspect.execute({}, { signal: new AbortController().signal });

  expect(result).toMatchObject({
    artifactId: artifact.id,
    outputMode: WeixinTemplateOutputMode.PromptOnly,
    prompt: "固定排版要求",
    basedOnArtifactId: null,
  });
  expect(tools.map((tool) => tool.name)).not.toContain("inspect_current_template");

  const isolated = await profile.tools(session, { getArtifact: async () => null });
  await expect(
    requiredTool(isolated, "inspect_template_candidate").execute(
      { artifactId: "artifact-other-session" },
      { signal: new AbortController().signal },
    ),
  ).rejects.toThrow("不存在或不属于当前会话");
});

test("weixin layout spec is available on demand instead of in the system prompt", async () => {
  const profile = createProfile(emptyWorkspace());
  const tools = await profile.tools(chatSession(), { getArtifact: async () => null });
  const spec = requiredTool(tools, "get_weixin_layout_spec");
  const result = await spec.execute({}, { signal: new AbortController().signal });

  expect(spec.description).toContain("Prompt+DSL");
  expect(result).toMatchObject({
    schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
    example: WEIXIN_LAYOUT_SPEC_EXAMPLE,
    idRules: {
      pattern: WEIXIN_LAYOUT_ID_PATTERN,
      componentIdsAreNotLimitedToExampleNames: true,
    },
  });
  const profileDslSchema = schemaObject(
    schemaObject(profile.artifactInterrupt.inputSchema.properties).dsl,
  );
  expect(profileDslSchema).toEqual(WEIXIN_LAYOUT_DSL_SCHEMA);
  expect(schemaObject(schemaObject(result).schema)).toEqual(WEIXIN_LAYOUT_DSL_SCHEMA);
  expect(
    schemaObject(
      schemaObject(schemaObject(schemaObject(WEIXIN_LAYOUT_DSL_SCHEMA.properties).assetSlots).items)
        .properties,
    ),
  ).toHaveProperty("required");
});

test("historical style extraction reports every URL result without retrying failed articles", async () => {
  const fetched: string[] = [];
  const profile = createWeixinTemplateChatbotProfile({
    workspace: emptyWorkspace(),
    connectionManager: {
      definitions: () => [{ id: "firecrawl", capabilities: ["source-fetch"] }],
      list: async () => [{ id: "fetch-1", connectorId: "firecrawl", enabled: true }],
      listByCapability: async (capability: string) =>
        capability === "source-fetch"
          ? [{ id: "fetch-1", connectorId: "firecrawl", enabled: true }]
          : [],
    } as unknown as ConnectorManager,
    connectors: {
      get: async () => ({
        async fetch(url: string) {
          fetched.push(url);
          if (url.endsWith("failed")) throw new Error("页面拒绝抓取");
          return [
            {
              id: "document-1",
              title: "参考文章",
              content: "# 参考文章",
              rawHtml: '<section style="color:#176b4d">正文</section>',
              url,
            },
          ];
        },
      }),
    } as unknown as ConnectorClientResolver,
  });
  const tools = await profile.tools(chatSession(), { getArtifact: async () => null });
  const extract = requiredTool(tools, "extract_reference_styles");
  const urls = ["https://mp.weixin.qq.com/s/success", "https://mp.weixin.qq.com/s/failed"];

  const result = await extract.execute({ urls }, { signal: new AbortController().signal });

  expect(fetched).toEqual(urls);
  expect(result).toMatchObject({
    references: [{ url: urls[0], sourceFormat: "html" }],
    failures: [{ url: urls[1], error: "页面拒绝抓取" }],
  });
});

test("editing sessions inspect only current v3 template artifacts", async () => {
  const template = storedTemplate();
  const profile = createProfile(workspaceWithTemplate(template));
  const session = chatSession({
    context: { method: "consultation", templateId: template.id },
  });
  const tools = await profile.tools(session, { getArtifact: async () => null });
  const inspect = requiredTool(tools, "inspect_current_template");

  const current = await inspect.execute({}, { signal: new AbortController().signal });
  expect(current).toMatchObject({
    versionId: "version-v3",
    outputMode: WeixinTemplateOutputMode.PromptOnly,
    prompt: "当前模板 Prompt",
  });

  await expect(
    inspect.execute({ versionId: "version-legacy" }, { signal: new AbortController().signal }),
  ).rejects.toThrow("指定模板版本不存在");
});

test("template proposal requires an explicit output mode consistent with DSL presence", async () => {
  const interrupt = createProfile(emptyWorkspace()).artifactInterrupt;
  const base = {
    prompt: "固定排版要求",
    designSummary: "克制的知识型排版",
    provenance: { method: "consultation", tags: ["克制"] },
  };
  expect(interrupt.description).toContain("调用本工具才表示候选已经生成");

  const promptOnly = await interrupt.parse({
    ...base,
    outputMode: WeixinTemplateOutputMode.PromptOnly,
  });
  expect(promptOnly.schemaVersion).toBe(WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION);
  expect(promptOnly.payload.dsl).toBeUndefined();
  expect(promptOnly.payload.outputMode).toBe(WeixinTemplateOutputMode.PromptOnly);

  expect(() =>
    interrupt.parse({
      ...base,
      outputMode: WeixinTemplateOutputMode.PromptOnly,
      dsl: WEIXIN_LAYOUT_SPEC_EXAMPLE as unknown as JsonValue,
    }),
  ).toThrow("Prompt-only 候选不能包含 DSL");
  expect(() =>
    interrupt.parse({ ...base, outputMode: WeixinTemplateOutputMode.PromptWithDsl }),
  ).toThrow("Prompt+DSL 候选必须包含 DSL");

  const promptWithDsl = await interrupt.parse({
    ...base,
    outputMode: WeixinTemplateOutputMode.PromptWithDsl,
    dsl: WEIXIN_LAYOUT_SPEC_EXAMPLE as unknown as JsonValue,
  });
  expect(promptWithDsl.payload.outputMode).toBe(WeixinTemplateOutputMode.PromptWithDsl);
  expect(promptWithDsl.payload.dsl).toEqual(WEIXIN_LAYOUT_SPEC_EXAMPLE);
});

function createProfile(workspace: WorkspaceRepository) {
  return createWeixinTemplateChatbotProfile({
    workspace,
    connectionManager: {
      definitions: () => [],
      list: async () => [],
      listByCapability: async () => [],
    } as unknown as ConnectorManager,
    connectors: { get: async () => null } as unknown as ConnectorClientResolver,
  });
}

function chatSession(changes: Partial<ChatSession> = {}): ChatSession {
  return {
    protocolVersion: CHATBOT_PROTOCOL_VERSION,
    id: "session-1",
    profileId: "channel-template-authoring/weixin/article",
    profileVersion: "3",
    title: "模板制作",
    status: ChatSessionStatus.Active,
    subject: { kind: "channel-template" },
    context: { method: "consultation" },
    revision: 1,
    createdAt: "2026-08-05T00:00:00.000Z",
    updatedAt: "2026-08-05T00:00:00.000Z",
    ...changes,
  };
}

function templateArtifact(sessionId: string, id: string): ChatArtifact {
  return {
    id,
    sessionId,
    ordinal: 1,
    kind: WEIXIN_LAYOUT_TEMPLATE_KIND,
    schemaVersion: WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
    checksum: "a".repeat(64),
    payload: {
      outputMode: WeixinTemplateOutputMode.PromptOnly,
      prompt: "固定排版要求",
      designSummary: "克制的知识型排版",
      provenance: { method: "consultation", tags: ["克制"] },
      compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
    },
    status: ChatArtifactStatus.Proposed,
    createdAt: "2026-08-05T00:00:00.000Z",
    updatedAt: "2026-08-05T00:00:00.000Z",
  };
}

function storedTemplate(): ChannelPublicationTemplate {
  return {
    id: "template-1",
    revision: 1,
    createdAt: "2026-08-05T00:00:00.000Z",
    updatedAt: "2026-08-05T00:00:00.000Z",
    name: "技术简报",
    enabled: true,
    channel: ChannelId.WeixinOfficialAccount,
    publicationType: "article",
    templateKind: WEIXIN_LAYOUT_TEMPLATE_KIND,
    activeVersionId: "version-v3",
    versions: [
      {
        id: "version-v3",
        version: 1,
        schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
        checksum: "c".repeat(64),
        compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        artifactSchemaVersion: WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
        artifact: {
          outputMode: WeixinTemplateOutputMode.PromptOnly,
          prompt: "当前模板 Prompt",
          designSummary: "当前模板摘要",
          provenance: { method: "consultation" },
          compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        },
        source: { kind: ChannelTemplateSourceKind.Chatbot, method: "consultation" },
        createdAt: "2026-08-05T00:00:00.000Z",
      },
    ],
  };
}

function emptyWorkspace(): WorkspaceRepository {
  return workspaceWithTemplate(null);
}

function workspaceWithTemplate(template: ChannelPublicationTemplate | null): WorkspaceRepository {
  return {
    ensureSchema: async () => {},
    list: async () => [],
    get: async (kind, id) =>
      kind === WorkspaceKind.ChannelTemplate && template?.id === id ? template : null,
    save: async (_kind, value) => value,
    remove: async () => false,
  } as WorkspaceRepository;
}

function requiredTool(tools: InteractiveChatTool[], name: string) {
  const tool = tools.find((item) => item.name === name);
  if (!tool) throw new Error(`缺少工具 ${name}`);
  return tool;
}

function schemaObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a JSON Schema object");
  }
  return value as Record<string, unknown>;
}
