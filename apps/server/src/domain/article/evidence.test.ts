import { expect, test } from "vitest";
import type { EvidenceUnit, MaterialSnapshot } from "./domain.ts";
import {
  EvidenceDiagnosticCode,
  evidenceLocatorIssues,
  selectPublishableEvidence,
} from "./evidence.ts";

const webpage: MaterialSnapshot = {
  id: "material-web",
  mediaType: "webpage",
  title: "普通网页",
  content: "网页正文包含真实陈述，也包含第二段可引用文字。",
  retrievedAt: "2026-12-30T00:00:00.000Z",
  contentHash: "hash-web",
};

const transcriptOnly: MaterialSnapshot = {
  id: "material-audio",
  mediaType: "audio",
  title: "播客转录",
  transcript: "欢迎大家收听，今天我们讨论真实话题和具体结论。",
  durationMs: 60_000,
  retrievedAt: "2026-12-30T00:00:00.000Z",
  contentHash: "hash-audio",
};

const emptyMaterial: MaterialSnapshot = {
  id: "material-empty",
  mediaType: "document",
  title: "空材料",
  retrievedAt: "2026-12-30T00:00:00.000Z",
  contentHash: "hash-empty",
};

function evidence(id: string, materialId: string, locator: EvidenceUnit["locator"]): EvidenceUnit {
  return { id, statement: "陈述", materialId, locator };
}

test("text locators require an excerpt present in material content or transcript", () => {
  expect(
    evidenceLocatorIssues(
      evidence("e1", webpage.id, { type: "text", excerpt: "真实陈述" }),
      webpage,
    ),
  ).toEqual([]);
  expect(
    evidenceLocatorIssues(
      evidence("e2", webpage.id, { type: "text", excerpt: "网页中不存在的摘录" }),
      webpage,
    ),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorMismatch })]);
  expect(
    evidenceLocatorIssues(
      evidence("e3", transcriptOnly.id, { type: "text", excerpt: "具体结论" }),
      transcriptOnly,
    ),
  ).toEqual([]);
  expect(
    evidenceLocatorIssues(
      evidence("e4", emptyMaterial.id, { type: "text", excerpt: "编造的摘录" }),
      emptyMaterial,
    ),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorMismatch })]);
});

test("time-range locators reject plain webpages without transcript or audio duration", () => {
  expect(
    evidenceLocatorIssues(
      evidence("e1", webpage.id, { type: "time-range", startMs: 0, endMs: 1000 }),
      webpage,
    ),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorInvalid })]);
  expect(
    evidenceLocatorIssues(
      evidence("e2", webpage.id, {
        type: "time-range",
        startMs: 0,
        endMs: 1000,
        transcript: "网页正文包含真实陈述",
      }),
      webpage,
    ),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorInvalid })]);
});

test("time-range locators validate transcript excerpt and duration on audio materials", () => {
  expect(
    evidenceLocatorIssues(
      evidence("e1", transcriptOnly.id, {
        type: "time-range",
        startMs: 0,
        endMs: 1000,
        transcript: "具体结论",
      }),
      transcriptOnly,
    ),
  ).toEqual([]);
  expect(
    evidenceLocatorIssues(
      evidence("e2", transcriptOnly.id, { type: "time-range", startMs: 0, endMs: 1000 }),
      transcriptOnly,
    ),
  ).toEqual([]);
  expect(
    evidenceLocatorIssues(
      evidence("e3", transcriptOnly.id, {
        type: "time-range",
        startMs: 0,
        endMs: 1000,
        transcript: "转录中不存在的句子",
      }),
      transcriptOnly,
    ),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorMismatch })]);
  expect(
    evidenceLocatorIssues(
      evidence("e4", transcriptOnly.id, {
        type: "time-range",
        startMs: 0,
        endMs: 70_000,
        transcript: "具体结论",
      }),
      transcriptOnly,
    ),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorInvalid })]);

  const durationOnly: MaterialSnapshot = {
    ...transcriptOnly,
    id: "material-duration-only",
    transcript: undefined,
    durationMs: 30_000,
  };
  expect(
    evidenceLocatorIssues(
      evidence("e5", durationOnly.id, { type: "time-range", startMs: 0, endMs: 1000 }),
      durationOnly,
    ),
  ).toEqual([]);
  expect(
    evidenceLocatorIssues(
      evidence("e6", durationOnly.id, {
        type: "time-range",
        startMs: 0,
        endMs: 1000,
        transcript: "没有转录却引用转录",
      }),
      durationOnly,
    ),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorMismatch })]);
});

test("page locators require material content and verify excerpts against it", () => {
  expect(
    evidenceLocatorIssues(evidence("e1", webpage.id, { type: "page", page: 1 }), webpage),
  ).toEqual([]);
  expect(
    evidenceLocatorIssues(
      evidence("e2", webpage.id, { type: "page", page: 2, excerpt: "第二段可引用文字" }),
      webpage,
    ),
  ).toEqual([]);
  expect(
    evidenceLocatorIssues(
      evidence("e3", webpage.id, { type: "page", page: 2, excerpt: "不存在的页码摘录" }),
      webpage,
    ),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorMismatch })]);
  expect(
    evidenceLocatorIssues(evidence("e4", webpage.id, { type: "page", page: 0 }), webpage),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorInvalid })]);
  expect(
    evidenceLocatorIssues(
      evidence("e5", transcriptOnly.id, { type: "page", page: 1 }),
      transcriptOnly,
    ),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorInvalid })]);
  expect(
    evidenceLocatorIssues(
      evidence("e6", transcriptOnly.id, { type: "page", page: 1, excerpt: "具体结论" }),
      transcriptOnly,
    ),
  ).toEqual([expect.objectContaining({ code: EvidenceDiagnosticCode.LocatorInvalid })]);
});

test("selectPublishableEvidence drops fabricated locators on plain webpages and transcript-only materials", () => {
  const { evidence: publishable } = selectPublishableEvidence(
    [webpage, transcriptOnly, emptyMaterial],
    [
      evidence("web-text", webpage.id, { type: "text", excerpt: "真实陈述" }),
      evidence("web-time", webpage.id, { type: "time-range", startMs: 0, endMs: 1000 }),
      evidence("web-page", webpage.id, { type: "page", page: 1, excerpt: "编造的页码摘录" }),
      evidence("audio-text", transcriptOnly.id, { type: "text", excerpt: "具体结论" }),
      evidence("audio-time", transcriptOnly.id, {
        type: "time-range",
        startMs: 0,
        endMs: 1000,
        transcript: "欢迎大家收听",
      }),
      evidence("audio-page", transcriptOnly.id, { type: "page", page: 1 }),
      evidence("empty-text", emptyMaterial.id, { type: "text", excerpt: "任何摘录" }),
    ],
  );

  expect(publishable.map((item) => item.id)).toEqual(["web-text", "audio-text", "audio-time"]);
});
