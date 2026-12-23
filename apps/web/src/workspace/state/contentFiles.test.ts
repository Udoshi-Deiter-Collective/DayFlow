import { expect, it } from 'vitest';
import { exportPath, fileNameFrom } from './contentFiles';

it('turns any title into a safe file name', () => {
  expect(fileNameFrom('Rounds: 3/4 "ICU"?')).toBe('Rounds 3 4 ICU');
  expect(fileNameFrom('../../etc/passwd')).toBe('etc passwd');
  expect(fileNameFrom(' \n ')).toBe('Untitled');
  expect(fileNameFrom('CON')).toBe('CON_');
  expect(fileNameFrom('é'.repeat(200))).toHaveLength(80);
  expect(fileNameFrom('Ends with dots...')).toBe('Ends with dots');
});

it('keeps the ending of an exported file and tells same-named files apart', () => {
  const id = 'abcdef12-0000-4000-8000-000000000000';
  expect(exportPath({ id, name: 'CT scan.dcm' })).toBe('files/abcdef12-CT scan.dcm');
  expect(exportPath({ id, name: `${'a'.repeat(200)}.pdf` })).toMatch(
    /^files\/abcdef12-a{80}\.pdf$/,
  );
  expect(exportPath({ id, name: '../../x/README' })).toBe('files/abcdef12-x README');
  expect(exportPath({ id, name: '.env' })).toBe('files/abcdef12-env');
});
