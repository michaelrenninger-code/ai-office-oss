import { execFileSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { samplePdf } from './office-beleg-fixtures.js';
export function raster(label: string, format: string) {
  return execFileSync('pdftoppm', ['-singlefile', '-r', '240', format, '-'], {
    input: samplePdf(label),
    maxBuffer: 3000000,
  });
}
// Embed only the pixels. A hidden text layer would invalidate this test.
export function image(label: string) {
  const pgm = raster(label, '-gray');
  const header = /^P5\s+(\d+)\s+(\d+)\s+255\n/u.exec(
    pgm.subarray(0, 64).toString('ascii'),
  )!;
  const pixels = pgm.subarray(header[0].length);
  assert.equal(pixels.length, Number(header[1]) * Number(header[2]));
  return (
    '\nq 640 0 0 100 0 0 cm BI /W ' +
    header[1] +
    ' /H ' +
    header[2] +
    ' /CS /G /BPC 8 /F [/AHx /Fl] ID\n' +
    deflateSync(pixels).toString('hex') +
    '>\nEI Q'
  );
}
