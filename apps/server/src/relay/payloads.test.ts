import { expect, test } from "vitest";
import { draftInput, newspicDraftInput } from "./payloads.ts";

test("relay draft input requires article fields", () => {
  expect(
    draftInput({ title: "标题", digest: "摘要", content: "<p>正文</p>", coverMediaId: "cover" }),
  ).toEqual({
    title: "标题",
    digest: "摘要",
    contentHtml: "<p>正文</p>",
    coverMediaId: "cover",
  });
  expect(() => draftInput({ title: "标题" })).toThrow(/digest 必填/);
});

test("relay newspic input validates image list bounds and trims ids", () => {
  expect(
    newspicDraftInput({
      title: " 短标题 ",
      content: " 纯文本正文 ",
      imageMediaIds: [" media-1 ", "media-2"],
    }),
  ).toEqual({
    title: "短标题",
    content: "纯文本正文",
    imageMediaIds: ["media-1", "media-2"],
  });
  expect(() => newspicDraftInput({ title: "标题", content: "正文", imageMediaIds: [] })).toThrow(
    /1-20 个非空字符串/,
  );
  expect(() =>
    newspicDraftInput({
      title: "标题",
      content: "正文",
      imageMediaIds: Array.from({ length: 21 }, (_, index) => `m-${index}`),
    }),
  ).toThrow(/1-20 个非空字符串/);
  expect(() =>
    newspicDraftInput({ title: "", content: "正文", imageMediaIds: ["media-1"] }),
  ).toThrow(/title 必填/);
});
