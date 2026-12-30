import { api, parseJson } from "./client.ts";
import type { PublicationDestinationSelection, PublicationSchedule, RunRecord } from "./types.ts";
import type { PageResult } from "./content-plans.ts";

export interface CreatePublicationSchedulePayload {
  name?: string;
  packageId: string;
  destinations: PublicationDestinationSelection[];
  scheduledFor: string;
  requireApproval: boolean;
  note?: string;
}

export interface UpdatePublicationSchedulePayload {
  revision: number;
  name?: string;
  destinations?: PublicationDestinationSelection[];
  scheduledFor?: string;
  requireApproval?: boolean;
  note?: string;
}

export interface CalendarAutomation {
  id: string;
  name: string;
  contentPlanId: string;
  cron: string;
  timezone: string;
  nextRunAt: string;
}

export interface CalendarResponse {
  from: string;
  to: string;
  schedules: PublicationSchedule[];
  runs: RunRecord[];
  automations: CalendarAutomation[];
}

export const listPublicationSchedules = (
  params: {
    status?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  } = {},
): Promise<PageResult<PublicationSchedule>> =>
  parseJson(
    api.api["publication-schedules"].$get({
      query: {
        ...(params.status ? { status: params.status } : {}),
        ...(params.from ? { from: params.from } : {}),
        ...(params.to ? { to: params.to } : {}),
        page: String(params.page ?? 1),
        pageSize: String(params.pageSize ?? 100),
      },
    }),
  );

export const createPublicationSchedule = (body: CreatePublicationSchedulePayload) =>
  parseJson<{ schedule: PublicationSchedule }>(
    api.api["publication-schedules"].$post({ json: body }),
  );

export const updatePublicationSchedule = (id: string, body: UpdatePublicationSchedulePayload) =>
  parseJson<{ schedule: PublicationSchedule }>(
    api.api["publication-schedules"][":id"].$patch({ param: { id }, json: body }),
  );

export const approvePublicationSchedule = (
  id: string,
  body: { revision: number; comment?: string },
) =>
  parseJson<{ schedule: PublicationSchedule }>(
    api.api["publication-schedules"][":id"].approve.$post({ param: { id }, json: body }),
  );

export const rejectPublicationSchedule = (
  id: string,
  body: { revision: number; comment?: string },
) =>
  parseJson<{ schedule: PublicationSchedule }>(
    api.api["publication-schedules"][":id"].reject.$post({ param: { id }, json: body }),
  );

export const cancelPublicationSchedule = (id: string, body: { revision: number }) =>
  parseJson<{ schedule: PublicationSchedule }>(
    api.api["publication-schedules"][":id"].cancel.$post({ param: { id }, json: body }),
  );

export const getCalendar = (from: string, to: string): Promise<CalendarResponse> =>
  parseJson(api.api.calendar.$get({ query: { from, to } }));
