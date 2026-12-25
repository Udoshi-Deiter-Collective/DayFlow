import { describe, expect, it } from 'vitest';
import {
  dayText,
  deleteNote,
  draftNote,
  fileLabel,
  isExpired,
  isTooLarge,
  problemOf,
  reportText,
  sizeText,
  timeText,
  untilText,
} from './fileText';

const DAY = 24 * 60 * 60 * 1000;
const NOON = new Date(2026, 11, 24, 12).getTime();
const day = (at: number): string =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });

describe('words about files', () => {
  it.each([
    [0, '0 B'],
    [1023, '1023 B'],
    [1024, '1 KB'],
    [4.25 * 1024 * 1024, '4.2 MB'],
    [15.9 * 1024 * 1024, '15 MB'],
    [100 * 1024 * 1024, '100 MB'],
  ])('%d bytes read as %s', (bytes, text) => {
    expect(sizeText(bytes)).toBe(text);
  });

  it('refuses one byte over 100 MB, and takes 100 MB', () => {
    expect(isTooLarge({ size: 104_857_600 })).toBe(false);
    expect(isTooLarge({ size: 104_857_601 })).toBe(true);
  });

  it('promises 90 days before sending, and the same day afterwards', () => {
    const until = NOON + 90 * DAY;
    expect(draftNote(NOON)).toBe(
      `Locked on this device before it is sent. Can be opened until ${dayText(until, NOON)} (90 days).`,
    );
    expect(dayText(until, NOON)).toContain('2027');
    expect(dayText(NOON + DAY, NOON)).toBe(day(NOON + DAY));
    expect(untilText(NOON + DAY, NOON)).toBe(`Until ${day(NOON + DAY)}`);
    expect(deleteNote(NOON + DAY, NOON)).toBe(
      `The locked file stays on DayFlow’s server until ${day(NOON + DAY)}. Nobody can open it without this message.`,
    );
    expect(isExpired(until, until)).toBe(false);
    expect(isExpired(until, until + 1)).toBe(true);
  });

  it('reads a file without a description by its kind, sender and name', () => {
    expect(fileLabel('picture', 'Maria', 'photo.jpg')).toBe('Picture from Maria, photo.jpg');
    expect(fileLabel('download', 'Maria', 'plan.pdf')).toBe('File from Maria, plan.pdf');
    expect(fileLabel('audio', 'Maria', 'note.webm')).toBe('Voice note from Maria, note.webm');
  });

  it('names a file in a report, and says that it is not sent', () => {
    expect(reportText('photo.jpg', ' ')).toBe('File: photo.jpg. The file itself isn’t sent.');
    expect(reportText('photo.jpg', 'Look')).toBe(
      'File: photo.jpg. The file itself isn’t sent.\nLook',
    );
  });

  it('has words for every failure, and none for a stop', () => {
    expect(problemOf({ code: 'expired' })).toBe('expired');
    expect(problemOf({ code: 'damaged' })).toBe('damaged');
    expect(problemOf({ code: 'no_answer' })).toBe('no_answer');
    expect(problemOf(new Error('anything'))).toBe('no_answer');
    expect(problemOf(null)).toBe('no_answer');
    expect(problemOf({ code: 'stopped' })).toBeNull();
  });
});

describe('timeText', () => {
  it('counts minutes and seconds', () => {
    expect(timeText(0)).toBe('0:00');
    expect(timeText(42_900)).toBe('0:42');
    expect(timeText(725_000)).toBe('12:05');
    expect(timeText(-5)).toBe('0:00');
  });
});
