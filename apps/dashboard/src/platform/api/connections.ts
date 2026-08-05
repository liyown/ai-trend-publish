import { apiJson, mutation } from "./http.ts";
import type { Connection, ConnectorDefinition, SaveConnectionPayload } from "./types.ts";
import type { PageResult } from "./content-plans.ts";

export const listConnections = (page = 1, pageSize = 20) =>
  apiJson<PageResult<Connection> & { definitions: ConnectorDefinition[] }>(
    `/api/connections?page=${page}&pageSize=${pageSize}`,
  );

export const createConnection = (body: SaveConnectionPayload) =>
  mutation<{ connection: Connection }>("/api/connections", "POST", body);

export const updateConnection = (id: string, body: SaveConnectionPayload) =>
  mutation<{ connection: Connection }>(`/api/connections/${encodeURIComponent(id)}`, "PATCH", body);

export const deleteConnection = (id: string) =>
  mutation<{ success: boolean }>(`/api/connections/${encodeURIComponent(id)}`, "DELETE");

export const testConnection = (body: SaveConnectionPayload) =>
  mutation<{ test: { success: boolean; message: string; latencyMs: number; checkedAt: string } }>(
    "/api/connections/test",
    "POST",
    body,
  );
