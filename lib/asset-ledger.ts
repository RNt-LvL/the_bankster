export type LedgerDirection = "debit" | "credit";

export type LedgerLine = {
  accountId: string;
  assetCode: "TON" | "USDT";
  network: "ton-mainnet" | "ton-testnet";
  direction: LedgerDirection;
  amountAtomic: string;
};

export type StakingPositionInput = {
  principalAtomic: string;
  rewardAtomic?: string;
  status: "planned" | "active" | "unbonding" | "completed" | "cancelled";
  startsAt?: string | null;
  unbondingEndsAt?: string | null;
};

const ATOMIC_AMOUNT = /^(?:0|[1-9]\d{0,77})$/;

/** Parse a positive, exact atomic-unit amount without floating-point arithmetic. */
export function parseAtomicAmount(value: unknown): bigint | null {
  if (typeof value !== "string" || !ATOMIC_AMOUNT.test(value)) return null;
  const amount = BigInt(value);
  return amount > 0n ? amount : null;
}

/**
 * Validate a double-entry posting before it is sent to the database.
 * Each asset/network pair must balance independently; mixed-asset netting is forbidden.
 */
export function validateBalancedLedgerLines(lines: unknown): lines is LedgerLine[] {
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > 200) return false;

  const totals = new Map<string, { debit: bigint; credit: bigint }>();
  for (const candidate of lines) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return false;
    const line = candidate as Record<string, unknown>;
    if (typeof line.accountId !== "string" || line.accountId.length < 1 || line.accountId.length > 128) return false;
    if (line.assetCode !== "TON" && line.assetCode !== "USDT") return false;
    if (line.network !== "ton-mainnet" && line.network !== "ton-testnet") return false;
    if (line.direction !== "debit" && line.direction !== "credit") return false;
    const amount = parseAtomicAmount(line.amountAtomic);
    if (amount === null) return false;

    const key = `${line.assetCode}:${line.network}`;
    const total = totals.get(key) ?? { debit: 0n, credit: 0n };
    total[line.direction] += amount;
    totals.set(key, total);
  }

  return totals.size > 0 && [...totals.values()].every((total) =>
    total.debit > 0n && total.debit === total.credit
  );
}

/** Validate staking lifecycle fields; this does not initiate or promise staking yield. */
export function validateStakingPosition(input: StakingPositionInput): boolean {
  const principal = parseAtomicAmount(input.principalAtomic);
  if (principal === null) return false;

  const reward = input.rewardAtomic ?? "0";
  if (!/^(?:0|[1-9]\d{0,77})$/.test(reward)) return false;

  const validDate = (value: string | null | undefined) =>
    value == null || (typeof value === "string" && Number.isFinite(Date.parse(value)));

  if (!validDate(input.startsAt) || !validDate(input.unbondingEndsAt)) return false;
  if (["active", "unbonding", "completed"].includes(input.status) && !input.startsAt) return false;
  if (input.status === "unbonding" && !input.unbondingEndsAt) return false;
  return true;
}

/** Idempotency keys are opaque client/server references, never authorization tokens. */
export function isValidLedgerIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" &&
    value.length >= 8 &&
    value.length <= 160 &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/.test(value);
}
