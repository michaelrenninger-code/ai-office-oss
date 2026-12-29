import { crc32, inflateSync } from 'node:zlib';
import { z } from 'zod';

// A small self-contained canvas export, never a URL, scriptable image or an
// attachment lookup. Check dimensions before bounded decompression.
export const profileLogo = z.strictObject({
  id: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  png: z.string().min(64).max(65536).base64(),
  hidden: z.boolean().optional(),
});

export function validProfilePng(png: string) {
  const bytes = Buffer.from(png, 'base64');
  if (
    bytes.toString('base64') !== png ||
    bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
  )
    return false;
  const blocks: Buffer[] = [];
  let stride = 0,
    height = 0;
  for (let i = 8; i + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(i),
      end = i + 8 + length;
    if (
      end + 4 > bytes.length ||
      crc32(bytes.subarray(i + 4, end)) !== bytes.readUInt32BE(end)
    )
      return false;
    const type = bytes.subarray(i + 4, i + 8).toString('latin1');
    const data = bytes.subarray(i + 8, end);
    if (i === 8) {
      if (type !== 'IHDR' || length !== 13) return false;
      const width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (
        !width ||
        width > 128 ||
        !height ||
        height > 128 ||
        data[8] !== 8 ||
        ![2, 6].includes(data[9]) ||
        data[10] ||
        data[11] ||
        data[12]
      )
        return false;
      stride = 1 + width * (data[9] === 6 ? 4 : 3);
    } else if (type === 'IDAT') blocks.push(data);
    else if (type === 'IEND') {
      if (length || end + 4 !== bytes.length || !blocks.length) return false;
      try {
        const raw = inflateSync(Buffer.concat(blocks), {
          maxOutputLength: height * stride,
        });
        if (raw.length !== height * stride) return false;
        for (let row = 0; row < height; row++)
          if (raw[row * stride] > 4) return false;
        return true;
      } catch {
        return false;
      }
    } else if (!['sRGB', 'gAMA', 'pHYs', 'cHRM', 'iCCP', 'cICP'].includes(type))
      return false;
    i = end + 4;
  }
  return false;
}
