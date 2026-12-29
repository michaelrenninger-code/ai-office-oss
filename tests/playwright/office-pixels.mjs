import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
export async function comparePair(page, dir, id, referenceDirectory) {
  const file = (prefix) => join(dir, prefix + '-' + id);
  const check = spawnSync(
    process.execPath,
    [
      join(referenceDirectory, 'vergleich14.cjs'),
      file('ref') + '.json',
      file('live') + '.json',
    ],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  );
  if (check.error || ![0, 1].includes(check.status) || !check.stdout.trim())
    throw Error(check.stderr || 'R14 comparison failed');
  const deviations = JSON.parse(check.stdout);
  const pair = ['ref', 'live'].map(
    (k) =>
      'data:image/png;base64,' +
      fs.readFileSync(file(k) + '.png').toString('base64'),
  );
  const { delta, thumb, ...metrics } = await page.evaluate(async (urls) => {
    const images = await Promise.all(
      urls.map(async (src) => {
        const img = new globalThis.Image();
        img.src = src;
        await img.decode();
        return img;
      }),
    );
    const { width: w, height: h } = images[0];
    if (images[1].width !== w || images[1].height !== h)
      throw Error('Mismatched image dimensions');
    const output = globalThis.document.createElement('canvas');
    output.width = w;
    output.height = h;
    const ctx = output.getContext('2d', { willReadFrequently: true });
    const [a, b] = images.map((im) => {
      ctx.drawImage(im, 0, 0);
      return ctx.getImageData(0, 0, w, h).data;
    });
    const diff = ctx.createImageData(w, h);
    let pixels = 0;
    const tiles = new Map();
    for (let p = 0; p < a.length; p += 4) {
      const d = Math.max(
        Math.abs(a[p] - b[p]),
        Math.abs(a[p + 1] - b[p + 1]),
        Math.abs(a[p + 2] - b[p + 2]),
        Math.abs(a[p + 3] - b[p + 3]),
      );
      if (d) {
        pixels++;
        const key =
          Math.floor(((p / 4) % w) / 32) * 32 +
          ',' +
          Math.floor(p / 4 / w / 32) * 32;
        tiles.set(key, (tiles.get(key) || 0) + 1);
      }
      diff.data[p] = d ? 255 : 24;
      diff.data[p + 1] = d ? Math.min(214, d) : 22;
      diff.data[p + 2] = d ? 150 : 35;
      diff.data[p + 3] = 255;
    }
    ctx.putImageData(diff, 0, 0);
    const preview = globalThis.document.createElement('canvas');
    const scale = Math.min(1, 438 / w, 415 / h);
    const width = Math.round(w * scale),
      height = Math.round(h * scale);
    preview.width = width * 3;
    preview.height = height;
    const g = preview.getContext('2d');
    g.imageSmoothingQuality = 'high';
    [...images, output].forEach((img, i) =>
      g.drawImage(img, i * width, 0, width, height),
    );
    return {
      width: w,
      height: h,
      pixels,
      percent: (100 * pixels) / (w * h),
      hotspots: [...tiles].sort((a, b) => b[1] - a[1]).slice(0, 8),
      delta: output.toDataURL(),
      thumb: preview.toDataURL(),
    };
  }, pair);
  for (const [k, v] of [
    ['diff', delta],
    ['preview', thumb],
  ])
    fs.writeFileSync(file(k) + '.png', Buffer.from(v.split(',')[1], 'base64'));
  const changes = {};
  for (const [, type] of deviations) changes[type] = (changes[type] ?? 0) + 1;
  const report = {
    id,
    ...metrics,
    changes,
    measurementCount: deviations.length,
    visualReview: 'offen',
  };
  fs.writeFileSync(
    file('diff') + '.json',
    JSON.stringify({ report, deviations }),
  );
  return report;
}
