import type { ChannelPublicationTemplate } from "./types.ts";
import type { PageResult } from "./content-plans.ts";
import { apiJson, mutation } from "./http.ts";

export const listChannelTemplates = (
  channel: string,
  publicationType: string,
  page = 1,
  pageSize = 20,
) =>
  apiJson<PageResult<ChannelPublicationTemplate>>(
    `/api/channel-templates?channel=${encodeURIComponent(channel)}&publicationType=${encodeURIComponent(publicationType)}&page=${page}&pageSize=${pageSize}`,
  );

export const activateChannelTemplateVersion = (
  templateId: string,
  versionId: string,
  revision: number,
) =>
  mutation<{ channelTemplate: ChannelPublicationTemplate }>(
    `/api/channel-templates/${encodeURIComponent(templateId)}/versions/${encodeURIComponent(versionId)}/activate`,
    "POST",
    { revision },
  );
