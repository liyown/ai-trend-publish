import { expect, test } from "vitest";
import {
  ChannelId,
  PublicationLayoutMode,
  WorkspaceKind,
  WritingStyleMode,
} from "@trendpublish/contracts";
import { publicationDestinationId } from "#publishing";
import { MemoryJobStore, MemoryRunStore, RunManager, RuntimeEventHub } from "#runtime";
import { createWorkspaceEntity, MemoryWorkspaceRepository } from "#workspace";
import { createPublicationSessions } from "./publication-sessions.ts";

test("publication sessions use the same destination id as publishing for layout and writing style", async () => {
  const workspace = new MemoryWorkspaceRepository();
  await workspace.save(
    WorkspaceKind.ChannelAccount,
    createWorkspaceEntity({
      id: "account-1",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "weixin-1",
      settings: {},
    }),
  );
  const runs = new RunManager(new MemoryRunStore(), new MemoryJobStore(), new RuntimeEventHub());
  const run = await runs.createRun({ kind: "content", trigger: { kind: "manual" } });
  const selection = {
    accountId: "account-1",
    publicationType: "article",
    layout: { mode: PublicationLayoutMode.Template, templateId: "template-1" },
    writingStyle: { mode: WritingStyleMode.Style, styleId: "style-1" },
  };
  const [session] = await createPublicationSessions(runs, workspace, run.id, [selection]);
  const expected = await publicationDestinationId({
    accountId: "account-1",
    channel: ChannelId.WeixinOfficialAccount,
    publicationType: "article",
    layout: selection.layout,
    writingStyle: selection.writingStyle,
    options: {},
  });
  expect(session?.destination?.destinationId).toBe(expected);
});
