/** About 900 KB of JPEG once decoded from base64. */
const MAX_URL_LENGTH = 1_200_000;

/**
 * Shrink a photo to a JPEG data URL before upload. 1600 px stays sharp on the item page
 * and is well under the server's 5 MB limit.
 */
export async function resizeImage(file: File, maxSize = 1600, quality = 0.85): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (context) context.imageSmoothingQuality = 'high';
  context?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let url = canvas.toDataURL('image/jpeg', quality);
  // A very detailed photo: compress harder, so a proxy's 1 MB request limit is never hit.
  for (let q = quality - 0.1; url.length > MAX_URL_LENGTH && q >= 0.55; q -= 0.1) {
    url = canvas.toDataURL('image/jpeg', q);
  }
  return url;
}

/** Date -> "2026-09-30T11:30", the format <input type="datetime-local"> wants. */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}
