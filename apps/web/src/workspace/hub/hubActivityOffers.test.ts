import { describe, expect, it } from 'vitest';
import { type ActivityFilter, activityOffers, type HubConnected } from './hubActivityOffers';

const NONE: HubConnected = {
  slack: false,
  teams: false,
  gdrive: false,
  onedrive: false,
  dropbox: false,
  canvas: false,
  classroom: false,
  github: false,
};
const ids = (filter: ActivityFilter, connected: Partial<HubConnected> = {}): readonly string[] =>
  activityOffers(filter, { ...NONE, ...connected }).map((o) => o.id);

describe('activityOffers', () => {
  it('suggests something else for each filter', () => {
    expect(ids('messaging')).toEqual(['slack', 'teams']);
    expect(ids('files')).toEqual(['gdrive', 'onedrive', 'dropbox']);
    expect(ids('work')).toEqual(['canvas', 'classroom', 'github']);
    expect(ids('all')).toEqual(['slack', 'gdrive', 'canvas']);
  });

  it('leaves out what is connected', () => {
    expect(ids('messaging', { slack: true })).toEqual(['teams']);
    expect(ids('all', { slack: true, teams: true, gdrive: true })).toEqual(['onedrive', 'canvas']);
  });
});
