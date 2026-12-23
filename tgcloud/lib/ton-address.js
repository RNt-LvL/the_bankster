/** Normalize raw or user-friendly TON addresses to workchain:hex form. */
export function normalizeTonAddress(value) {
  if (typeof value !== "string" || value.length > 76) return null;
  const raw = value.match(/^(-?\d+):([0-9a-fA-F]{64})$/);
  if (raw) {
    const workchain = Number(raw[1]);
    if (!Number.isSafeInteger(workchain) || workchain < -2147483648 || workchain > 2147483647) return null;
    return workchain + ":" + raw[2].toLowerCase();
  }
  if (!/^[A-Za-z0-9_-]{48}$/.test(value)) return null;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const encoded = value.replace(/-/g, "+").replace(/_/g, "/");
  const decoded = [];
  let accumulator = 0, bitCount = 0;
  for (const char of encoded) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) return null;
    accumulator = (accumulator << 6) | digit;
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      decoded.push((accumulator >> bitCount) & 0xff);
      accumulator &= (1 << bitCount) - 1;
    }
  }
  if (decoded.length !== 36 || bitCount !== 0) return null;
  const bytes = Uint8Array.from(decoded);
  const addressTag = bytes[0] & 0x7f;
  if (addressTag !== 0x11 && addressTag !== 0x51) return null;
  let crc = 0;
  for (const byte of bytes.subarray(0, 34)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  if (bytes[34] !== (crc >> 8) || bytes[35] !== (crc & 0xff)) return null;
  const workchain = bytes[1] > 127 ? bytes[1] - 256 : bytes[1];
  return workchain + ":" + Array.from(bytes.subarray(2, 34), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
