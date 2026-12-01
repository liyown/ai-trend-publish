import type { ChannelPublicationTemplate } from "./types.ts";
import type { PageResult } from "./content-plans.ts";
import { apiJson, mutation } from "./http.ts";

export interface UploadedChannelTemplateAsset {
  id: string;
  uri: string;
  mimeType: string;
  checksum: string;
  alt: string;
}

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

export const uploadChannelTemplateAsset = (
  file: File,
  input: { channel: string; publicationType: string; alt: string },
) => {
  const form = new FormData();
  form.set("file", file);
  form.set("channel", input.channel);
  form.set("publicationType", input.publicationType);
  form.set("alt", input.alt);
  return apiJson<{ asset: UploadedChannelTemplateAsset }>("/api/channel-template-assets", {
    method: "POST",
    body: form,
  });
};
