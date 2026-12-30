import type { WeixinDraftInput, WeixinNewspicDraftInput } from "#connectors";

export class RelayRequestError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
  ) {
    super(message);
    this.name = "RelayRequestError";
  }
}

export function draftInput(payload: Record<string, unknown>): WeixinDraftInput {
  const required = (key: string) => {
    const value = payload[key];
    if (typeof value !== "string" || !value.trim()) throw new RelayRequestError(`${key} 必填`, 400);
    return value;
  };
  return {
    title: required("title"),
    digest: required("digest"),
    contentHtml: required("content"),
    coverMediaId: required("coverMediaId"),
  };
}

export function newspicDraftInput(payload: Record<string, unknown>): WeixinNewspicDraftInput {
  const required = (key: string) => {
    const value = payload[key];
    if (typeof value !== "string" || !value.trim()) {
      throw new RelayRequestError(`${key} 必填`, 400);
    }
    return value.trim();
  };
  const rawImages = payload.imageMediaIds;
  if (
    !Array.isArray(rawImages) ||
    rawImages.length < 1 ||
    rawImages.length > 20 ||
    !rawImages.every((item) => typeof item === "string" && item.trim())
  ) {
    throw new RelayRequestError("imageMediaIds 必须是 1-20 个非空字符串", 400);
  }
  return {
    title: required("title"),
    content: required("content"),
    imageMediaIds: rawImages.map((item) => (item as string).trim()),
  };
}
