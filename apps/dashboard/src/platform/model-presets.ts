import type { SaveConnectionPayload } from "./api/types.ts";

export interface ModelProviderPreset {
  id: string;
  label: string;
  badge: string;
  summary: string;
  connectorId: "openai-compatible" | "gemini";
  connectionName: string;
  endpointUrl: string;
  defaultModel: string;
  keyPlaceholder: string;
  keyHelpUrl?: string;
  keyHelpLabel?: string;
}

export const MODEL_PROVIDER_PRESETS: readonly ModelProviderPreset[] = [
  {
    id: "deepseek",
    label: "DeepSeek V3",
    badge: "推荐 · 性价比最高",
    summary: "国内直连、写中文深度稿极稳、原生 Tool Calling 完整。",
    connectorId: "openai-compatible",
    connectionName: "DeepSeek V3",
    endpointUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    keyPlaceholder: "sk-...",
    keyHelpUrl: "https://platform.deepseek.com/api_keys",
    keyHelpLabel: "去 DeepSeek 控制台获取 Key",
  },
  {
    id: "gemini",
    label: "Google Gemini 2.5 Flash",
    badge: "免费额度 · 工具调用极稳",
    summary: "Google AI Studio 提供慷慨免费额度，长上下文与查证速度快。",
    connectorId: "gemini",
    connectionName: "Google Gemini 2.5 Flash",
    endpointUrl: "https://generativelanguage.googleapis.com",
    defaultModel: "gemini-2.5-flash",
    keyPlaceholder: "AIza...",
    keyHelpUrl: "https://aistudio.google.com/apikey",
    keyHelpLabel: "去 Google AI Studio 免费领 Key",
  },
  {
    id: "qwen",
    label: "通义千问 Qwen Plus",
    badge: "国内直连 · 中文写作强",
    summary: "阿里云百炼 OpenAI 兼容接口，中文语感自然、延迟低。",
    connectorId: "openai-compatible",
    connectionName: "通义千问 Qwen Plus",
    endpointUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-plus",
    keyPlaceholder: "sk-...",
    keyHelpUrl: "https://bailian.console.aliyun.com/",
    keyHelpLabel: "去阿里云百炼获取 Key",
  },
  {
    id: "zhipu",
    label: "智谱 GLM-4 Plus",
    badge: "国内直连 · 新人免费包",
    summary: "智谱开放平台自带新人赠送 Token，中文技术与行业解读表现好。",
    connectorId: "openai-compatible",
    connectionName: "智谱 GLM-4 Plus",
    endpointUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-plus",
    keyPlaceholder: "输入智谱 API Key",
    keyHelpUrl: "https://open.bigmodel.cn/usercenter/apikeys",
    keyHelpLabel: "去智谱开放平台获取 Key",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    badge: "全球聚合 · Claude / GPT",
    summary: "一个 Key 自由切换 Claude Sonnet 4、GPT-4.1、Gemini 等全球模型。",
    connectorId: "openai-compatible",
    connectionName: "OpenRouter",
    endpointUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-sonnet-4",
    keyPlaceholder: "sk-or-v1-...",
    keyHelpUrl: "https://openrouter.ai/keys",
    keyHelpLabel: "去 OpenRouter 获取 Key",
  },
  {
    id: "openai",
    label: "OpenAI GPT-4.1",
    badge: "稳定标杆",
    summary: "官方 OpenAI 接口，指令遵循与结构化输出稳定。",
    connectorId: "openai-compatible",
    connectionName: "OpenAI GPT-4.1",
    endpointUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
    keyPlaceholder: "sk-proj-...",
    keyHelpUrl: "https://platform.openai.com/api-keys",
    keyHelpLabel: "去 OpenAI 控制台获取 Key",
  },
  {
    id: "custom-openai",
    label: "自定义中转 / Ollama",
    badge: "完全可控",
    summary: "填写任意 OpenAI Compatible 网关、OneAPI 或本机 Ollama 地址。",
    connectorId: "openai-compatible",
    connectionName: "自定义对话模型",
    endpointUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "qwen2.5:14b",
    keyPlaceholder: "sk-... 或 ollama",
  },
] as const;

export function buildPresetConnectionPayload(
  preset: ModelProviderPreset,
  input: {
    apiKey: string;
    endpointUrl?: string;
    model?: string;
    name?: string;
  },
): SaveConnectionPayload {
  const endpoint = (input.endpointUrl ?? preset.endpointUrl).trim();
  const model = (input.model ?? preset.defaultModel).trim();
  const name = (input.name ?? preset.connectionName).trim() || preset.connectionName;

  if (preset.connectorId === "gemini") {
    return {
      connectorId: "gemini",
      name,
      enabled: true,
      settings: {
        apiHost: endpoint,
        model,
      },
      credentials: {
        apiKey: input.apiKey.trim(),
      },
    };
  }

  return {
    connectorId: "openai-compatible",
    name,
    enabled: true,
    settings: {
      baseUrl: endpoint,
      model,
    },
    credentials: {
      apiKey: input.apiKey.trim(),
    },
  };
}
