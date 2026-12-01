import { expect, test } from "vite-plus/test";
import { uploadChannelTemplateAsset } from "./channel-templates.ts";

test("channel template asset uploads keep multipart headers and safe metadata", async () => {
  const originalFetch = globalThis.fetch;
  let submitted: FormData | undefined;
  let submittedHeaders: Headers | undefined;
  globalThis.fetch = async (_input, init) => {
    submitted = init?.body as FormData;
    submittedHeaders = new Headers(init?.headers);
    return new Response(
      JSON.stringify({
        asset: {
          id: "template-asset-checksum",
          uri: "object://template-assets/checksum.png",
          mimeType: "image/png",
          checksum: "a".repeat(64),
          alt: "纸张纹理",
        },
      }),
      { status: 201, headers: { "Content-Type": "application/json" } },
    );
  };

  try {
    const file = new File([new Uint8Array([1, 2, 3])], "texture.png", {
      type: "image/png",
    });
    const result = await uploadChannelTemplateAsset(file, {
      channel: "weixin-official-account",
      publicationType: "article",
      alt: "纸张纹理",
    });

    expect(submitted).toBeInstanceOf(FormData);
    expect(submitted?.get("file")).toBe(file);
    expect(submitted?.get("channel")).toBe("weixin-official-account");
    expect(submitted?.get("publicationType")).toBe("article");
    expect(submittedHeaders?.has("Content-Type")).toBe(false);
    expect(result.asset.alt).toBe("纸张纹理");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
