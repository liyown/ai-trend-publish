import { api, parseJson } from "./client.ts";
import type { HealthResponse, WorkspaceSnapshot } from "./types.ts";

export function assertWorkspace(workspace: WorkspaceSnapshot): void {
  const required = [
    "automations",
    "identities",
    "knowledgeBases",
    "sourceCollections",
    "contentPlans",
    "channelAccounts",
    "contentPackages",
    "reviewRequests",
    "publications",
    "jobs",
    "connections",
    "connectorDefinitions",
    "contentStrategies",
    "writingStyles",
    "publicationTypeProfiles",
  ] as const;
  const missing = required.filter((key) => !Array.isArray(workspace[key]));
  if (missing.length) throw new Error(`Dashboard 与 API 版本不一致：缺少 ${missing.join(", ")}`);
}

export const getWorkspace = async (): Promise<WorkspaceSnapshot> => {
  const data = await parseJson<{ workspace: WorkspaceSnapshot }>(api.api.workspace.$get());
  assertWorkspace(data.workspace);
  return data.workspace;
};

export const getHealth = (): Promise<HealthResponse> =>
  parseJson<HealthResponse>(api.api.health.$get());
