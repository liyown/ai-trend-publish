import { expect, test } from "vitest";
import { ChannelId } from "@trendpublish/contracts";
import { MemoryTaskStore, TaskRunner } from "#runtime";
import type { TelegramPublishClient } from "#connectors";
import type { PreparedPublication } from "../domain.ts";
import { TelegramChannelAdapter } from "./extended-channels.ts";
import { buildTelegramCaptionHtml, splitTextChunks } from "./standard-channel.ts";

test("splitTextChunks keeps HTML tags and entities intact and rebalances tags", () => {
  const html = `<b>${"长文本&amp;内容".repeat(30)}</b><i>${"结尾".repeat(10)}</i>`;
  const chunks = splitTextChunks(html, 100);
  expect(chunks.length).toBeGreaterThan(1);
  for (const chunk of chunks) {
    expect(chunk.length).toBeLessThanOrEqual(100);
    expect((chunk.match(/<b>/g) ?? []).length).toBe((chunk.match(/<\/b>/g) ?? []).length);
    expect((chunk.match(/<i>/g) ?? []).length).toBe((chunk.match(/<\/i>/g) ?? []).length);
    expect(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-f]+;)/i.test(chunk)).toBe(false);
  }
  const visible = chunks
    .map((chunk) => chunk.replace(/<[^>]+>/g, ""))
    .join("")
    .replaceAll("&amp;", "&");
  const expected = html.replace(/<[^>]+>/g, "").replaceAll("&amp;", "&");
  expect(visible).toBe(expected);
});

test("buildTelegramCaptionHtml truncates text before wrapping tags and entities", () => {
  const title = "标题<&>".repeat(200);
  const digest = "摘要&内容".repeat(300);
  const caption = buildTelegramCaptionHtml(title, digest, 1024);
  expect(caption.length).toBeLessThanOrEqual(1024);
  expect(caption.startsWith("<b>")).toBe(true);
  expect((caption.match(/<b>/g) ?? []).length).toBe(1);
  expect((caption.match(/<\/b>/g) ?? []).length).toBe(1);
  if (caption.includes("<i>")) {
    expect((caption.match(/<i>/g) ?? []).length).toBe(1);
    expect(caption.endsWith("</i>")).toBe(true);
  }
  expect(/&(?!amp;|lt;|gt;)/.test(caption)).toBe(false);
});

test("Telegram adapter splits long HTML into balanced chunks under the message limit", async () => {
  const sent: string[] = [];
  const client = {
    settings: {
      apiBaseUrl: "https://api.telegram.org",
      chatId: "@channel",
      disableWebPagePreview: false,
      disableNotification: false,
    },
    async sendPhoto() {
      throw new Error("sendPhoto not expected without cover asset");
    },
    async sendMessage(input: { html: string }) {
      sent.push(input.html);
      return { messageId: sent.length };
    },
  } as unknown as TelegramPublishClient;
  const adapter = new TelegramChannelAdapter({
    resolveClient: async () => client,
    assetLoader: {
      async load() {
        throw new Error("asset loader should not be used without a cover asset");
      },
    },
  });
  const html = `<b>${"正文&amp;内容".repeat(1200)}</b>`;
  const prepared = {
    id: "prepared-tg",
    checksum: "checksum-tg",
    preparationKey: "key",
    packageId: "pkg",
    packageChecksum: "pkg-checksum",
    destinationId: "dest",
    accountId: "account",
    adapterId: ChannelId.TelegramChannel,
    adapterVersion: "1",
    title: "标题",
    digest: "摘要",
    body: { format: "html", content: html },
    assets: [],
    accountRevision: 1,
    createdAt: "2026-07-14T00:00:00.000Z",
  } as unknown as PreparedPublication;

  const receipt = await adapter.publish(
    prepared,
    {
      id: "account",
      channel: ChannelId.TelegramChannel,
      name: "TG",
      connectionId: "c",
      revision: 1,
    },
    {
      task: new TaskRunner(new MemoryTaskStore()).forJob("tg-html"),
      idempotencyKey: "idem-tg",
      now: () => new Date("2026-07-14T00:00:00.000Z"),
    },
  );

  expect(receipt.status).toBe("succeeded");
  expect(sent.length).toBeGreaterThan(1);
  for (const chunk of sent) {
    expect(chunk.length).toBeLessThanOrEqual(4000);
    expect((chunk.match(/<b>/g) ?? []).length).toBe((chunk.match(/<\/b>/g) ?? []).length);
    expect(/&(?!amp;|lt;|gt;)/.test(chunk)).toBe(false);
  }
});
