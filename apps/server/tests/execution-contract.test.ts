import { test } from "vitest";
import {
  JobStatus as ContractJobStatus,
  TaskEffect as ContractTaskEffect,
  TaskStatus as ContractTaskStatus,
} from "@trendpublish/contracts";
import { assertEquals } from "#shared/test";
import {
  JobStatus as RuntimeJobStatus,
  TaskEffect as RuntimeTaskEffect,
  TaskStatus as RuntimeTaskStatus,
} from "#runtime";

test("HTTP execution vocabulary stays aligned with runtime serialization", () => {
  assertEquals(ContractJobStatus, RuntimeJobStatus);
  assertEquals(ContractTaskStatus, RuntimeTaskStatus);
  assertEquals(ContractTaskEffect, RuntimeTaskEffect);
});
