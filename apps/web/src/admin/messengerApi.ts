/** The messenger's admin routes. No route returns messages, except what a report holds. */

import { requestJson } from './api';

export type AgeBand = '13-15' | '16-17' | '18+';

export interface ReportSummary {
  readonly id: string;
  readonly reporterAccountId: string;
  readonly reportedAccountId: string | null;
  readonly category: string;
  readonly messageCount: number;
  readonly createdAt: string;
  readonly closedAt: string | null;
  readonly legalHoldUntil: string | null;
}

export interface OpenedReport {
  readonly report: {
    readonly category: string;
    readonly reason: string;
    readonly messages: readonly {
      readonly eventId: string;
      readonly senderId: string;
      readonly sentAt: string;
      readonly text: string;
      readonly isShortened?: boolean;
    }[];
  };
  readonly notice: string;
}

export interface AgeReview {
  readonly accountId: string;
  readonly displayName: string;
  readonly ageBand: AgeBand;
  readonly previousBand: AgeBand | null;
  readonly reviewSince: string;
}

export interface MessengerHealth {
  readonly homeserverUp: boolean;
  readonly counts: Readonly<Record<string, number | null>>;
  readonly limits: Readonly<Record<string, number | boolean>>;
}

const BASE = '/v1/admin/messenger';
const account = (id: string): string => `${BASE}/accounts/${encodeURIComponent(id)}`;
const report = (id: string): string => `${BASE}/reports/${encodeURIComponent(id)}`;

export const messengerAdminApi = {
  health: () => requestJson<MessengerHealth>(`${BASE}/health`),
  reports: (status: 'open' | 'closed') =>
    requestJson<{ reports: readonly ReportSummary[] }>(`${BASE}/reports?status=${status}`),
  /** Recorded: who opened which report, and when. */
  openReport: (id: string) => requestJson<OpenedReport>(`${report(id)}/read`, { method: 'POST' }),
  closeReport: (id: string) =>
    requestJson<{ ok: boolean }>(`${report(id)}/close`, { method: 'POST' }),
  holdReport: (id: string, until: string | null) =>
    requestJson<{ ok: boolean }>(`${report(id)}/hold`, {
      method: 'PUT',
      body: JSON.stringify({ until }),
    }),
  ageReviews: () => requestJson<{ reviews: readonly AgeReview[] }>(`${BASE}/age-band-reviews`),
  setAgeBand: (accountId: string, ageBand: AgeBand) =>
    requestJson<{ ok: boolean }>(`${account(accountId)}/age-band`, {
      method: 'PUT',
      body: JSON.stringify({ ageBand }),
    }),
  messagingOff: (accountId: string) =>
    requestJson<{ ok: boolean }>(`${account(accountId)}/messaging-off`, { method: 'POST' }),
};
