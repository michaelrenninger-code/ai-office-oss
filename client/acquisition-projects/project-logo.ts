export const projectLogoMimeTypes = ['image/png', 'image/jpeg', 'image/webp'];
const maxUploadBytes = 10 * 1024 * 1024;
const maxLogoEdge = 64;
const maxLogoLength = 24_000;

export async function rasterProjectLogo(file: File): Promise<string> {
  if (
    !projectLogoMimeTypes.includes(file.type) ||
    !file.size ||
    file.size > maxUploadBytes
  ) {
    throw new Error('Unsupported logo file');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(
      1,
      maxLogoEdge / Math.max(bitmap.width, bitmap.height),
    );
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    if (!isProjectLogo(png)) throw new Error('Invalid raster logo');
    return png;
  } finally {
    bitmap.close();
  }
}

export function isProjectLogo(value: string) {
  return (
    value.length <= maxLogoLength &&
    /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u.test(value)
  );
}
