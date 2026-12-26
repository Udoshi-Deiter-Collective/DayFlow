import { REPORT_RETENTION_DAYS } from './reports.js';

const MAX_DAYS = 3650;

/**
 * Days a closed report is kept. Read whether or not the messenger is on, so that switching it off
 * never deletes a report earlier than configured. Never below the 180 days the database demands.
 */
export function parseReportDays(value: string | undefined): number {
  const text = value?.trim();
  if (!text) return REPORT_RETENTION_DAYS;
  const days = Number(text);
  if (!/^\d+$/.test(text) || days < REPORT_RETENTION_DAYS || days > MAX_DAYS) {
    throw new Error(
      `DAYFLOW_MESSENGER_REPORT_DAYS must be a whole number from ${REPORT_RETENTION_DAYS} to ${MAX_DAYS}`,
    );
  }
  return days;
}
