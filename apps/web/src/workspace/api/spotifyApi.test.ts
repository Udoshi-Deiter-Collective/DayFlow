import { describe, expect, it } from 'vitest';
import { parseSpotifyCallback } from '../router';
import { clampSpotifyVolume, formatSpotifyDuration, nextSpotifyRepeatMode } from './spotifyApi';

describe('spotifyApi helpers', () => {
  it('formats track and podcast durations cleanly', () => {
    expect(formatSpotifyDuration(0)).toBe('0:00');
    expect(formatSpotifyDuration(-100)).toBe('0:00');
    expect(formatSpotifyDuration(9_000)).toBe('0:09');
    expect(formatSpotifyDuration(243_000)).toBe('4:03');
    expect(formatSpotifyDuration(3_725_000)).toBe('1:02:05');
  });

  it('cycles repeat modes and clamps volume percentages', () => {
    expect(nextSpotifyRepeatMode('off')).toBe('context');
    expect(nextSpotifyRepeatMode('context')).toBe('track');
    expect(nextSpotifyRepeatMode('track')).toBe('off');

    expect(clampSpotifyVolume(-10)).toBe(0);
    expect(clampSpotifyVolume(140)).toBe(100);
    expect(clampSpotifyVolume(64.6)).toBe(65);
    expect(clampSpotifyVolume(Number.NaN)).toBe(50);
  });

  it('parses Spotify OAuth callback signals from overview or hub hashes and queries', () => {
    expect(parseSpotifyCallback('', '#overview?spotify=ok')).toEqual({ status: 'ok' });
    expect(parseSpotifyCallback('', '#hub?spotify=cancelled')).toEqual({ status: 'cancelled' });
    expect(parseSpotifyCallback('?spotify=ok', '')).toEqual({ status: 'ok' });
    expect(parseSpotifyCallback('', '#overview')).toBeNull();
  });
});
