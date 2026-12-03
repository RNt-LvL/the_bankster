export function isTonAddress(value: string): boolean {
  const address = value.trim();
  // TON raw form: workchain:64-hex account id. Friendly form: base64url,
  // 36 bytes encoded without padding (48 characters).
  return /^(?:-1|0):[a-fA-F0-9]{64}$/.test(address) || /^[A-Za-z0-9_-]{48}$/.test(address);
}

export function parseTonAmountToNano(value: string): bigint | null {
  const input = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,9})?$/.test(input)) return null;
  const [whole, fraction = ""] = input.split(".");
  const nano = BigInt(whole) * 1_000_000_000n + BigInt((fraction + "000000000").slice(0, 9));
  return nano > 0n ? nano : null;
}
