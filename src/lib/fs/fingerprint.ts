const SAMPLE_BYTES = 64 * 1024; // 64 KB head + 64 KB tail

function bytesToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Computes a fast, collision-resistant content fingerprint using file size plus
 * SHA-256 of the first 64 KB and last 64 KB (capturing both MP4 header & moov trailer).
 */
export async function computeFileFingerprint(file: Blob): Promise<string> {
  const size = file.size;
  const headEnd = Math.min(size, SAMPLE_BYTES);
  const headBuffer = await file.slice(0, headEnd).arrayBuffer();

  let combined: Uint8Array;
  if (size <= SAMPLE_BYTES) {
    combined = new Uint8Array(headBuffer);
  } else {
    const tailStart = Math.max(headEnd, size - SAMPLE_BYTES);
    const tailBuffer = await file.slice(tailStart, size).arrayBuffer();
    combined = new Uint8Array(headBuffer.byteLength + tailBuffer.byteLength);
    combined.set(new Uint8Array(headBuffer), 0);
    combined.set(new Uint8Array(tailBuffer), headBuffer.byteLength);
  }

  const hashBuffer = await crypto.subtle.digest('SHA-256', combined as BufferSource);
  return `${size}:${bytesToHex(hashBuffer)}`;
}

/**
 * Checks if the file begins with a standard ISO Base Media File Format (MP4/MOV) ftyp box.
 */
export async function hasIsoBmffHeader(file: Blob): Promise<boolean> {
  if (file.size < 12) return false;
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  // Bytes 4..7 should be ASCII "ftyp" (0x66 0x74 0x79 0x70)
  return header[4] === 0x66 && header[5] === 0x74 && header[6] === 0x79 && header[7] === 0x70;
}
