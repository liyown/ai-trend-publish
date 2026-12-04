import { extractText } from "unpdf";
import { z } from "zod";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import { ConnectorError } from "../errors.ts";
import { assertPublicHttpUrl } from "../url-policy.ts";
import type {
  AudioTranscribeClient,
  AudioTranscribeInput,
  AudioTranscribeOutput,
  CallContext,
  SourceDocument,
  SourceFetchClient,
} from "../types.ts";
import { decodeXmlEntities, parseFeedXml } from "./source-parsers.ts";

const empty = z.object({});
const fetchOp = { name: "source.fetch", capability: "source-fetch" } as const;
const transcribeOp = { name: "audio.transcribe", capability: "audio-transcribe" } as const;

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

// ── 1. PDF Document Parser (Pure JS via unpdf) ───────────────────────────────

export async function parsePdfBytesToText(bytes: Uint8Array): Promise<{
  text: string;
  totalPages: number;
}> {
  if (bytes.byteLength < 4 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
    throw new ConnectorError({
      kind: "invalid_response",
      message: "目标文件不是有效的 PDF 文档（魔数校验失败）",
    });
  }
  const { text, totalPages } = await extractText(new Uint8Array(bytes), { mergePages: false });
  const pages = Array.isArray(text) ? text : [String(text ?? "")];
  const formatted = pages
    .map((pageText, index) => {
      const cleaned = pageText.replace(/\s+/g, " ").trim();
      return cleaned ? `## Page ${index + 1}\n\n${cleaned}` : "";
    })
    .filter(Boolean)
    .join("\n\n");
  return { text: formatted, totalPages };
}

export const pdfDocumentConnector = defineConnector({
  id: "pdf-document",
  version: 1,
  displayName: "PDF 论文与研报解析",
  description: "免 Key、零原生依赖提取任意公开 PDF 研报、白皮书与 arXiv 论文的分页正文。",
  category: ConnectorCategory.Source,
  builtIn: true,
  group: "多模态与文档解析",
  capabilities: ["source-fetch"],
  settingsSchema: empty,
  credentialsSchema: empty,
  fields: [],
  requestOverrides: false,
  create(context) {
    return {
      "source-fetch": {
        async fetch(url: string, call: CallContext = {}): Promise<SourceDocument[]> {
          const target = url.trim();
          assertPublicHttpUrl(target);
          const response = await context.execute(
            fetchOp,
            {
              url: target,
              method: "GET",
              headers: { Accept: "application/pdf, application/octet-stream;q=0.9" },
            },
            call,
          );
          const pdfBytes = new Uint8Array(response.arrayBuffer());
          if (pdfBytes.byteLength > MAX_PDF_BYTES) {
            throw new ConnectorError({
              kind: "invalid_response",
              message: `PDF 文件过大（超过 ${Math.round(MAX_PDF_BYTES / (1024 * 1024))} MB 上限）`,
            });
          }
          const parsed = await parsePdfBytesToText(pdfBytes);
          const filename =
            new URL(target).pathname.split("/").filter(Boolean).at(-1) || "document.pdf";
          return [
            {
              id: `pdf-${crypto.randomUUID()}`,
              mediaType: "document",
              title: decodeURIComponent(filename),
              url: target,
              content:
                parsed.text ||
                `PDF 共 ${parsed.totalPages} 页，未提取到可选中文本（可能为纯扫描图片 PDF）。`,
              sourceName: "pdf-document",
            },
          ];
        },
      },
    };
  },
  async check() {
    return "PDF 纯 JS 解析引擎就绪（支持最大 25 MB 公开 PDF 研报与论文）";
  },
});

// ── 2. YouTube Transcript Extractor ──────────────────────────────────────────

export function extractYoutubeVideoId(rawUrl: string): string | undefined {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host === "youtu.be") {
      return parsed.pathname.replace(/^\//, "").split("/")[0] || undefined;
    }
    if (host.endsWith("youtube.com")) {
      const v = parsed.searchParams.get("v");
      if (v) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") {
        return parts[1] || undefined;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function parseYoutubeCaptionXml(xml: string): string {
  const matches = [...xml.matchAll(/<text\b[^>]*start="([^"]+)"[^>]*>([\s\S]*?)<\/text>/gi)];
  const lines: string[] = [];
  for (const match of matches) {
    const startSec = Number.parseFloat(match[1] ?? "0");
    const text = decodeXmlEntities((match[2] ?? "").replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    const mins = Math.floor(startSec / 60);
    const secs = Math.floor(startSec % 60);
    const stamp = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    lines.push(`[${stamp}] ${text}`);
  }
  return lines.join("\n");
}

export const youtubeTranscriptConnector = defineConnector({
  id: "youtube-transcript",
  version: 1,
  displayName: "YouTube 视频字幕提取",
  description: "免 Key 直取 YouTube 视频标题、简介、时长与多语种官方/自动字幕轨道。",
  category: ConnectorCategory.Source,
  builtIn: true,
  group: "多模态与文档解析",
  capabilities: ["source-fetch"],
  settingsSchema: empty,
  credentialsSchema: empty,
  fields: [],
  requestOverrides: false,
  create(context) {
    return {
      "source-fetch": {
        async fetch(url: string, call: CallContext = {}): Promise<SourceDocument[]> {
          const videoId = extractYoutubeVideoId(url);
          if (!videoId) {
            throw new ConnectorError({
              kind: "invalid_request",
              message: `不是有效的 YouTube 视频链接：${url}`,
            });
          }
          const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
          const watchRes = await context.execute(
            fetchOp,
            {
              url: watchUrl,
              method: "GET",
              headers: {
                "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
              },
            },
            call,
          );
          const html = watchRes.text();
          const playerMatch = /ytInitialPlayerResponse\s*=\s*(\{[\s\S]*?\});/.exec(html);
          let title = `YouTube Video (${videoId})`;
          let author: string | undefined;
          let description = "";
          let durationMs: number | undefined;
          let captionUrl: string | undefined;

          if (playerMatch?.[1]) {
            try {
              const player = JSON.parse(playerMatch[1]) as {
                videoDetails?: {
                  title?: string;
                  author?: string;
                  shortDescription?: string;
                  lengthSeconds?: string;
                };
                captions?: {
                  playerCaptionsTracklistRenderer?: {
                    captionTracks?: Array<{ languageCode?: string; baseUrl?: string }>;
                  };
                };
              };
              if (player.videoDetails?.title) title = player.videoDetails.title;
              if (player.videoDetails?.author) author = player.videoDetails.author;
              if (player.videoDetails?.shortDescription) {
                description = player.videoDetails.shortDescription;
              }
              if (player.videoDetails?.lengthSeconds) {
                const sec = Number.parseInt(player.videoDetails.lengthSeconds, 10);
                if (Number.isFinite(sec)) durationMs = sec * 1000;
              }
              const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
              const preferred =
                tracks.find((t) => t.languageCode?.startsWith("zh")) ??
                tracks.find((t) => t.languageCode?.startsWith("en")) ??
                tracks[0];
              captionUrl = preferred?.baseUrl;
            } catch {
              // Fall back to page metadata.
            }
          }

          let transcript = "";
          if (captionUrl) {
            try {
              assertPublicHttpUrl(captionUrl);
              const captionRes = await context.execute(
                fetchOp,
                { url: captionUrl, method: "GET" },
                call,
              );
              transcript = parseYoutubeCaptionXml(captionRes.text());
            } catch {
              // Keep metadata + description if caption fetch fails.
            }
          }

          const content = [
            description ? `## 视频简介\n\n${description}` : "",
            transcript
              ? `## 视频字幕\n\n${transcript}`
              : "（未获取到可用字幕轨道，仅返回视频简介）",
          ]
            .filter(Boolean)
            .join("\n\n");

          return [
            {
              id: `youtube-${videoId}`,
              mediaType: "video",
              title,
              url: watchUrl,
              content,
              ...(transcript ? { transcript } : {}),
              ...(durationMs ? { durationMs } : {}),
              ...(author ? { author } : {}),
              sourceName: "youtube-transcript",
            },
          ];
        },
      },
    };
  },
  async check() {
    return "YouTube 字幕提取器就绪（支持 youtube.com/watch、youtu.be 与 shorts 链接）";
  },
});

// ── 3. Bilibili Video Info & Subtitle Extractor ──────────────────────────────

export function extractBilibiliBvid(rawUrl: string): string | undefined {
  const match = /\b(BV[0-9A-Za-z]{10})\b/.exec(rawUrl);
  return match?.[1];
}

export const bilibiliSubtitleConnector = defineConnector({
  id: "bilibili-subtitle",
  version: 1,
  displayName: "B 站视频信息与字幕提取",
  description: "免 Key 提取 B 站视频标题、UP 主、简介、时长与公开 CC 字幕。",
  category: ConnectorCategory.Source,
  builtIn: true,
  group: "多模态与文档解析",
  capabilities: ["source-fetch"],
  settingsSchema: empty,
  credentialsSchema: empty,
  fields: [],
  requestOverrides: false,
  create(context) {
    return {
      "source-fetch": {
        async fetch(url: string, call: CallContext = {}): Promise<SourceDocument[]> {
          const bvid = extractBilibiliBvid(url);
          if (!bvid) {
            throw new ConnectorError({
              kind: "invalid_request",
              message: `未在链接中识别到 B 站 BV 号：${url}`,
            });
          }
          const viewRes = await context.execute(
            fetchOp,
            {
              url: `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
              method: "GET",
              headers: {
                "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
                Referer: "https://www.bilibili.com/",
              },
            },
            call,
          );
          const viewJson = viewRes.json<{
            code?: number;
            message?: string;
            data?: {
              title?: string;
              desc?: string;
              duration?: number;
              pubdate?: number;
              cid?: number;
              owner?: { name?: string };
              subtitle?: {
                list?: Array<{ lan?: string; subtitle_url?: string }>;
              };
            };
          }>();
          if (viewJson.code !== 0 || !viewJson.data) {
            throw new ConnectorError({
              kind: "provider",
              message: viewJson.message || `获取 B 站视频 ${bvid} 信息失败`,
            });
          }

          const info = viewJson.data;
          let transcript = "";
          const subtitleTrack = info.subtitle?.list?.find((item) => item.subtitle_url);
          if (subtitleTrack?.subtitle_url) {
            const subUrl = subtitleTrack.subtitle_url.startsWith("//")
              ? `https:${subtitleTrack.subtitle_url}`
              : subtitleTrack.subtitle_url;
            try {
              assertPublicHttpUrl(subUrl);
              const subRes = await context.execute(fetchOp, { url: subUrl, method: "GET" }, call);
              const subJson = subRes.json<{
                body?: Array<{ from?: number; content?: string }>;
              }>();
              transcript = (subJson.body ?? [])
                .map((row) => {
                  const sec = row.from ?? 0;
                  const stamp = `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
                  return row.content ? `[${stamp}] ${row.content.trim()}` : "";
                })
                .filter(Boolean)
                .join("\n");
            } catch {
              // Fall back cleanly to video description.
            }
          }

          const canonicalUrl = `https://www.bilibili.com/video/${bvid}`;
          const content = [
            info.desc ? `## 视频简介\n\n${info.desc}` : "",
            transcript
              ? `## 视频字幕\n\n${transcript}`
              : "（该视频未提供免登录公开 CC 字幕，已返回完整标题与简介；如需登录态字幕可搭配浏览器扩展采集）",
          ]
            .filter(Boolean)
            .join("\n\n");

          return [
            {
              id: `bilibili-${bvid}`,
              mediaType: "video",
              title: info.title || bvid,
              url: canonicalUrl,
              content,
              ...(transcript ? { transcript } : {}),
              ...(typeof info.duration === "number" ? { durationMs: info.duration * 1000 } : {}),
              ...(info.owner?.name ? { author: info.owner.name } : {}),
              ...(typeof info.pubdate === "number"
                ? { publishedAt: new Date(info.pubdate * 1000).toISOString() }
                : {}),
              sourceName: "bilibili-subtitle",
            },
          ];
        },
      },
    };
  },
  async check() {
    return "B 站视频字幕提取器就绪（支持 BV 号链接解析）";
  },
});

// ── 4. Audio / Podcast ASR Transcriber (OpenAI Whisper Compatible) ───────────

const audioTranscribeSettingsSchema = z.object({
  baseUrl: z.string().url().default("https://api.openai.com/v1"),
  model: z.string().min(1).default("whisper-1"),
  language: z.string().default(""),
});

const audioTranscribeCredentialsSchema = z.object({
  apiKey: z.string().min(1),
});

export const audioTranscribeConnector = defineConnector({
  id: "audio-transcribe",
  version: 1,
  displayName: "播客与音频语音转写（Whisper / ASR）",
  description:
    "兼容 OpenAI Whisper / Groq / SiliconFlow / 自建 Faster-Whisper，将播客或音频直链转写为带原文出处的文字稿。",
  category: ConnectorCategory.Source,
  group: "多模态与文档解析",
  capabilities: ["audio-transcribe", "source-fetch"],
  settingsSchema: audioTranscribeSettingsSchema,
  credentialsSchema: audioTranscribeCredentialsSchema,
  fields: [
    {
      key: "baseUrl",
      location: "settings",
      label: "ASR 接口基地址",
      input: "url",
      required: true,
      defaultValue: "https://api.openai.com/v1",
      placeholder: "https://api.openai.com/v1 或 https://api.groq.com/openai/v1",
      order: 10,
    },
    {
      key: "model",
      location: "settings",
      label: "语音转写模型",
      input: "text",
      required: true,
      defaultValue: "whisper-1",
      placeholder: "whisper-1 / whisper-large-v3-turbo / FunAudioLLM/SenseVoiceSmall",
      order: 20,
    },
    {
      key: "language",
      location: "settings",
      label: "默认语言代码（可选）",
      input: "text",
      required: false,
      placeholder: "zh 或 en（留空自动识别）",
      order: 30,
    },
    {
      key: "apiKey",
      location: "credentials",
      label: "API Key",
      input: "password",
      required: true,
      order: 40,
    },
  ],
  requestOverrides: true,
  create(context) {
    const client = new AudioTranscribeClientImpl(context);
    return {
      "audio-transcribe": client,
      "source-fetch": client,
    };
  },
  async check(context, signal) {
    const base = context.settings.baseUrl.replace(/\/+$/, "");
    await context.execute(
      transcribeOp,
      { url: `${base}/models`, method: "GET" },
      { signal },
      { Authorization: `Bearer ${context.credentials.apiKey}` },
    );
    return `已连接语音转写服务（模型：${context.settings.model}）`;
  },
});

class AudioTranscribeClientImpl implements AudioTranscribeClient, SourceFetchClient {
  constructor(
    private readonly context: ConnectorCreateContext<
      z.infer<typeof audioTranscribeSettingsSchema>,
      z.infer<typeof audioTranscribeCredentialsSchema>
    >,
  ) {}

  async transcribe(
    input: AudioTranscribeInput,
    call: CallContext = {},
  ): Promise<AudioTranscribeOutput> {
    const base = this.context.settings.baseUrl.replace(/\/+$/, "");
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(input.bytes)], { type: input.mimeType }),
      input.filename,
    );
    form.append("model", this.context.settings.model);
    const lang = (input.language ?? this.context.settings.language).trim();
    if (lang) form.append("language", lang);
    if (input.prompt) form.append("prompt", input.prompt);
    form.append("response_format", "verbose_json");

    const response = await this.context.execute(
      transcribeOp,
      {
        url: `${base}/audio/transcriptions`,
        method: "POST",
        body: form,
      },
      call,
      { Authorization: `Bearer ${this.context.credentials.apiKey}` },
    );
    const json = response.json<{ text?: string; language?: string; duration?: number }>();
    if (!json.text?.trim()) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "语音转写接口未返回有效文本",
      });
    }
    return {
      text: json.text.trim(),
      ...(json.language ? { language: json.language } : {}),
      ...(typeof json.duration === "number"
        ? { durationMs: Math.round(json.duration * 1000) }
        : {}),
    };
  }

  async fetch(url: string, call: CallContext = {}): Promise<SourceDocument[]> {
    let audioUrl = url.trim();
    let title = new URL(audioUrl).pathname.split("/").filter(Boolean).at(-1) || "audio";
    assertPublicHttpUrl(audioUrl);

    // If URL is a podcast RSS feed, pick its latest audio enclosure automatically.
    const headOrGet = await this.context.execute(fetchOp, { url: audioUrl, method: "GET" }, call);
    const contentType = headOrGet.headers.get("content-type")?.toLowerCase() ?? "";
    let audioBytes = new Uint8Array(headOrGet.arrayBuffer());
    let mimeType = contentType.split(";")[0]?.trim() || "audio/mpeg";

    if (contentType.includes("xml") || contentType.includes("rss")) {
      const entries = parseFeedXml(headOrGet.text(), audioUrl);
      const latestAudio = entries.find((entry) => entry.enclosureUrl);
      if (!latestAudio?.enclosureUrl) {
        throw new ConnectorError({
          kind: "invalid_response",
          message: "播客 RSS 中未找到可下载的音频附件（enclosure）",
        });
      }
      audioUrl = latestAudio.enclosureUrl;
      title = latestAudio.title;
      mimeType = latestAudio.enclosureType || "audio/mpeg";
      assertPublicHttpUrl(audioUrl);
      const audioRes = await this.context.execute(fetchOp, { url: audioUrl, method: "GET" }, call);
      audioBytes = new Uint8Array(audioRes.arrayBuffer());
    }

    if (audioBytes.byteLength > MAX_AUDIO_BYTES) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: `音频文件超过 ${Math.round(MAX_AUDIO_BYTES / (1024 * 1024))} MB 转写上限`,
      });
    }

    const result = await this.transcribe(
      {
        bytes: audioBytes,
        filename: title.includes(".") ? title : `${title}.mp3`,
        mimeType,
      },
      call,
    );

    return [
      {
        id: `audio-${crypto.randomUUID()}`,
        mediaType: "audio",
        title,
        url: audioUrl,
        content: result.text,
        transcript: result.text,
        ...(result.durationMs ? { durationMs: result.durationMs } : {}),
        sourceName: "audio-transcribe",
      },
    ];
  }
}

export const multimodalSourceConnectors = [
  pdfDocumentConnector,
  youtubeTranscriptConnector,
  bilibiliSubtitleConnector,
  audioTranscribeConnector,
];
