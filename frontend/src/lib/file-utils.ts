/** Extracts the filename from a Content-Disposition header with a fallback. */
export function extractFileNameFromDisposition(headerValue: unknown, fallback: string): string {
  if (typeof headerValue !== 'string') return fallback;
  const match = /filename="?([^";]+)"?/i.exec(headerValue);
  return match?.[1]?.trim() || fallback;
}

/** Triggers a browser file download from an in-memory Blob. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Reads a browser File as a base64 string (chunk-safe for large Excel templates). */
export async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
