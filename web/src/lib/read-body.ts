// Read a request body, giving up (null) once it passes `max` bytes.
// Content-Length can be missing (a chunked upload), so count what arrives
// rather than trusting the header. Throws if the upload breaks off.
export async function readBodyBytes(request: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// The same, as text.
export async function readBody(request: Request, max: number): Promise<string | null> {
  const bytes = await readBodyBytes(request, max);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}
