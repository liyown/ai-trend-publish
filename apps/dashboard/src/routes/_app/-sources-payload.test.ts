import { expect, test } from "vitest";
import { buildCustomApiConfig } from "./-sources-payload.ts";

const baseConfig = {
  url: " https://api.example.com/trends ",
  method: "GET" as const,
  titleField: " title ",
  urlField: " url ",
};

test("clearing custom API headers drops previously stored headers", () => {
  const previous = {
    ...baseConfig,
    headers: { Authorization: "Bearer old-secret", "X-Old": "1" },
  };
  expect(buildCustomApiConfig(previous, "")).toEqual({
    url: "https://api.example.com/trends",
    method: "GET",
    titleField: "title",
    urlField: "url",
  });
  expect(buildCustomApiConfig(previous, "{}")).toEqual({
    url: "https://api.example.com/trends",
    method: "GET",
    titleField: "title",
    urlField: "url",
  });
});

test("custom API headers parse valid JSON and reject invalid shapes", () => {
  const next = buildCustomApiConfig(baseConfig, '{"X-Token":"abc"}');
  expect(next.headers).toEqual({ "X-Token": "abc" });
  expect(() => buildCustomApiConfig(baseConfig, "[]")).toThrow(/JSON 对象/);
  expect(() => buildCustomApiConfig(baseConfig, '{"X-Token": 1}')).toThrow(/字符串键值对象/);
  expect(() => buildCustomApiConfig(baseConfig, "not json")).toThrow();
});
