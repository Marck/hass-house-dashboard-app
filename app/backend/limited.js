// Reads a response body up to a limit. Content-Length can be missing or wrong
// (a chunked answer has none), so the bytes are counted as they arrive and
// reading stops at the limit: an oversized answer is never held in memory.

/** The body as a Buffer, or null when it is larger than `max` bytes. */
export async function readLimited(res, max) {
  if (Number(res.headers.get('content-length')) > max) return null;
  const chunks = [];
  let total = 0;
  for await (const chunk of res.body || []) {
    total += chunk.length;
    if (total > max) return null; // leaving the loop cancels the rest
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}
