function decodeBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]{48}$/.test(value)) return null;
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  try {
    const binary = atob(normalized);
    if (binary.length !== 36) return null;
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function isFriendlyTonAddress(value: string): boolean {
  const bytes = decodeBase64Url(value);
  if (!bytes) return false;
  if ((bytes[0] & 0x80) !== 0) return false; // Reject testnet-only friendly addresses.\n  const tag = bytes[0] & 0x7f;
  if (tag !== 0x11 && tag !== 0x51) return false;
  const workchain = bytes[1] > 127 ? bytes[1] - 256 : bytes[1];
  if (workchain !== 0 && workchain !== -1) return false;
  const expected = crc16Xmodem(bytes.subarray(0, 34));
  const actual = (bytes[34] << 8) | bytes[35];
  return expected === actual;
}

export function isTonAddress(value: string): boolean {
  const address = value.trim();
  // Raw form: workchain:64-hex account id. Friendly form includes a CRC16 checksum.
  return /^(?:-1|0):[a-fA-F0-9]{64}$/.test(address) || isFriendlyTonAddress(address);
}

export function parseTonAmountToNano(value: string): bigint | null {
  const input = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,9})?$/.test(input)) return null;
  const [whole, fraction = ""] = input.split(".");
  const nano = BigInt(whole) * 1_000_000_000n + BigInt((fraction + "000000000").slice(0, 9));
  // TON Connect serializes message amounts as uint64 nanoTON.
  return nano > 0n && nano <= 18_446_744_073_709_551_615n ? nano : null;
}
