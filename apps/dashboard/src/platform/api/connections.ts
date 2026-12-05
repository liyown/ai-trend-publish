import { api, parseJson } from "./client.ts";
import type {
  Connection,
  ConnectorDefinition,
  ExtensionNodeStatus,
  ExtensionPairTicketResponse,
  SaveConnectionPayload,
} from "./types.ts";
import type { PageResult } from "./content-plans.ts";

export const listConnections = (
  page = 1,
  pageSize = 20,
  category?: string,
): Promise<
  PageResult<Connection> & {
    definitions: ConnectorDefinition[];
    countsByCategory?: Record<string, number>;
    totalAll?: number;
    executorStatuses?: ExtensionNodeStatus[];
  }
> =>
  parseJson(
    api.api.connections.$get({
      query: {
        page: String(page),
        pageSize: String(pageSize),
        ...(category && category !== "all" ? { category } : {}),
      },
    }),
  );

export const createConnection = (body: SaveConnectionPayload) =>
  parseJson<{ connection: Connection }>(api.api.connections.$post({ json: body }));

export const updateConnection = (id: string, body: SaveConnectionPayload) =>
  parseJson<{ connection: Connection }>(
    api.api.connections[":id"].$patch({ param: { id }, json: body }),
  );

export const deleteConnection = (id: string) =>
  parseJson<{ success: boolean }>(api.api.connections[":id"].$delete({ param: { id } }));

export const testConnection = (body: SaveConnectionPayload) =>
  parseJson<{ test: { success: boolean; message: string; latencyMs: number; checkedAt: string } }>(
    api.api.connections.test.$post({ json: body }),
  );

export const issueExtensionPairTicket = (body: { connectionId?: string; nodeName?: string } = {}) =>
  parseJson<ExtensionPairTicketResponse>(
    api.api.connections["browser-extension"]["pair-ticket"].$post({ json: body }),
  );
