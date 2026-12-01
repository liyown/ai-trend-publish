import type { ChannelPublicationTemplate } from "./types.ts";
import type { PageResult } from "./content-plans.ts";
import { api, parseJson, uploadFormData } from "./client.ts";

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
): Promise<PageResult<ChannelPublicationTemplate>> =>
  parseJson(
    api.api["channel-templates"].$get({
      query: {
        channel,
        publicationType,
        page,
        pageSize,
      },
    }),
  );

export const activateChannelTemplateVersion = (
  templateId: string,
  versionId: string,
  revision: number,
) =>
  parseJson<{ channelTemplate: ChannelPublicationTemplate }>(
    api.api["channel-templates"][":id"].versions[":versionId"].activate.$post({
      param: { id: templateId, versionId },
      json: { revision },
    }),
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
  return uploadFormData<{ asset: UploadedChannelTemplateAsset }>(
    "/api/channel-template-assets",
    form,
  );
};
