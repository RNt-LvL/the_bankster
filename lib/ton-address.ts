/**
 * Normalize a TON raw or user-friendly address to workchain:hex form.
 * Friendly addresses are accepted only when their tag and CRC16-CCITT checksum are valid.
 */
export function normalizeTonAddress(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 76) return null;
  const rawMatch = value.match(/^(-?\d+):([0-9a-fA-F]{64})$/);
  if (rawMatch) {
    const workchain = Number(rawMatch[1]);
    if (!Number.isSafeInteger(workchain) || workchain < -2147483648 || workchain > 2147483647) return null;
    return `${workchain}:${rawMatch[2].toLowerCase()}`;
  }
  if (!/^[A-Za-z0-9_-]{48}$/.test(value)) return null;

  const bytes = Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  const addressTag = bytes[0] & 0x7f;
  if (bytes.length !== 36 || (addressTag !== 0x11 && addressTag !== 0x51)) return null;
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
  return `${workchain}:${bytes.subarray(2, 34).toString("hex")}`;
}
