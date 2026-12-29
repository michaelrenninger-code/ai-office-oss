import type { ProfileLogo } from '../../c-contract.js';

export const sourceTypes = ['image/png', 'image/jpeg', 'image/webp'];
const maxSourceBytes = 2_000_000;
const maxPngLength = 65_536;
const pngPrefix = 'data:image/png;base64,';

export function logoSource(logo?: ProfileLogo) {
  if (logo?.hidden) return;
  const png = logo?.png;
  if (
    png &&
    png.length <= maxPngLength &&
    /^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/u.test(png)
  )
    return pngPrefix + png;
}

function recognized(bytes: Uint8Array) {
  return (
    [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes[i] === value) ||
    [255, 216, 255].every((value, i) => bytes[i] === value) ||
    (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP')
  );
}

export async function prepareLogo(file: File): Promise<ProfileLogo> {
  if (
    !file.size ||
    file.size > maxSourceBytes ||
    !sourceTypes.includes(file.type)
  )
    throw Error('Unsupported profile logo');
  if (!recognized(new Uint8Array(await file.slice(0, 12).arrayBuffer())))
    throw Error('Invalid image signature');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    if (!longest) throw Error('Missing dimensions');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw Error('Missing canvas context');
    for (const limit of [128, 96]) {
      const scale = Math.min(1, limit / longest);
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png').slice(pngPrefix.length);
      if (logoSource({ png })) return { png };
    }
    throw Error('Image exceeds profile logo limit');
  } finally {
    URL.revokeObjectURL(url);
  }
}
