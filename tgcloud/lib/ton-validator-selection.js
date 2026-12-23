import { parseTONCatchainConfigCell } from "./ton-config-params.js";

function fail(code) { throw new Error("TON_VALIDATOR_SELECTION_" + code); }

function hexToBytes(value) {
  if (typeof value !== "string" || value.length !== 64 || !/^[0-9a-f]{64}$/i.test(value)) fail("INVALID_HASH");
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function writeUintLE(target, offset, value, bytes) {
  let n = BigInt(value);
  for (let i = 0; i < bytes; i += 1) {
    target[offset + i] = Number(n & 255n);
    n >>= 8n;
  }
}

function crc32c(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0x82f63b78 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

class ValidatorSetPRNG {
  constructor(workchain, shard, catchainSeqno) {
    this.workchain = workchain;
    this.shard = BigInt.asUintN(64, BigInt(shard));
    this.catchainSeqno = catchainSeqno;
    this.seed = new Uint8Array(32);
    this.hash = new Uint8Array(64);
    this.position = 8;
  }
  nextUint64() {
    if (this.position >= 8) {
      const input = new Uint8Array(32 + 8 + 4 + 4);
      input.set(this.seed, 0);
      writeUintLE(input, 32, this.shard, 8);
      // tonutils-go's PRNG hashes shard, workchain and catchain seqno in big-endian order.
      for (let i = 0; i < 8; i += 1) input[32 + i] = Number((this.shard >> BigInt((7 - i) * 8)) & 255n);
      input[40] = (this.workchain >>> 24) & 255;
      input[41] = (this.workchain >>> 16) & 255;
      input[42] = (this.workchain >>> 8) & 255;
      input[43] = this.workchain & 255;
      input[44] = (this.catchainSeqno >>> 24) & 255;
      input[45] = (this.catchainSeqno >>> 16) & 255;
      input[46] = (this.catchainSeqno >>> 8) & 255;
      input[47] = this.catchainSeqno & 255;
      this.hash = new Uint8Array(awaitDigestSyncPlaceholder(input));
      this.incrementSeed();
      this.position = 0;
    }
    let value = 0n;
    for (let i = 0; i < 8; i += 1) value = (value << 8n) | BigInt(this.hash[this.position * 8 + i]);
    this.position += 1;
    return value;
  }
  incrementSeed() {
    for (let i = this.seed.length - 1; i >= 0; i -= 1) {
      this.seed[i] = (this.seed[i] + 1) & 255;
      if (this.seed[i] !== 0) break;
    }
  }
}

// SHA-512 is asynchronous in WebCrypto. The selector below uses the async PRNG
// path so no non-standard synchronous hash implementation is required.
class AsyncValidatorSetPRNG {
  constructor(workchain, shard, catchainSeqno) {
    this.workchain = workchain;
    this.shard = BigInt.asUintN(64, BigInt(shard));
    this.catchainSeqno = catchainSeqno;
    this.seed = new Uint8Array(32);
    this.hash = null;
    this.position = 8;
  }
  async nextUint64() {
    if (this.position >= 8) {
      const input = new Uint8Array(48);
      input.set(this.seed, 0);
      for (let i = 0; i < 8; i += 1) input[32 + i] = Number((this.shard >> BigInt((7 - i) * 8)) & 255n);
      input[40] = (this.workchain >>> 24) & 255;
      input[41] = (this.workchain >>> 16) & 255;
      input[42] = (this.workchain >>> 8) & 255;
      input[43] = this.workchain & 255;
      input[44] = (this.catchainSeqno >>> 24) & 255;
      input[45] = (this.catchainSeqno >>> 16) & 255;
      input[46] = (this.catchainSeqno >>> 8) & 255;
      input[47] = this.catchainSeqno & 255;
      this.hash = new Uint8Array(await crypto.subtle.digest("SHA-512", input));
      for (let i = this.seed.length - 1; i >= 0; i -= 1) {
        this.seed[i] = (this.seed[i] + 1) & 255;
        if (this.seed[i] !== 0) break;
      }
      this.position = 0;
    }
    let value = 0n;
    for (let i = 0; i < 8; i += 1) value = (value << 8n) | BigInt(this.hash[this.position * 8 + i]);
    this.position += 1;
    return value;
  }
  async nextRanged(range) {
    return Number((BigInt(range) * await this.nextUint64()) >> 64n);
  }
}

function serializeValidatorSetHash(catchainSeqno, validators) {
  const vectorHeaderBytes = 8;
  const itemBytes = 32 + 8 + 32;
  const bytes = new Uint8Array(4 + vectorHeaderBytes + validators.length * itemBytes);
  writeUintLE(bytes, 0, catchainSeqno, 4);
  writeUintLE(bytes, 4, 0x1cb5c415, 4);
  writeUintLE(bytes, 8, validators.length, 4);
  let offset = 12;
  for (const validator of validators) {
    bytes.set(hexToBytes(validator.publicKeyHex), offset); offset += 32;
    writeUintLE(bytes, offset, BigInt(validator.weight), 8); offset += 8;
    bytes.set(hexToBytes(validator.adnlAddressHex), offset); offset += 32;
  }
  return bytes;
}

export function calculateTONValidatorSetHashShort(catchainSeqno, validators) {
  if (!Number.isInteger(catchainSeqno) || catchainSeqno < 0 ||
      !Array.isArray(validators) || validators.length < 1) fail("INVALID_HASH_INPUT");
  if (validators.some((item) => !item.adnlAddressHex)) fail("VALIDATOR_ADNL_ADDRESS_REQUIRED");
  return crc32c(serializeValidatorSetHash(catchainSeqno, validators));
}

export async function selectTONMainchainValidators(validatorSet, catchainConfig, block, catchainSeqno) {
  if (!validatorSet || !Array.isArray(validatorSet.validators) ||
      !Number.isInteger(validatorSet.main) || validatorSet.main < 1 ||
      validatorSet.main > validatorSet.validators.length ||
      !Number.isInteger(validatorSet.utimeSince) || !Number.isInteger(validatorSet.utimeUntil) ||
      !block || block.workchain !== -1 ||
      !Number.isInteger(block.genUtime) ||
      block.genUtime < validatorSet.utimeSince || block.genUtime >= validatorSet.utimeUntil ||
      !Number.isInteger(catchainSeqno) || catchainSeqno < 0 ||
      !catchainConfig || typeof catchainConfig.shuffleMcValidators !== "boolean") {
    fail("INVALID_OR_INACTIVE_VALIDATOR_SET");
  }

  let selected = validatorSet.validators.slice(0, validatorSet.main);
  if (catchainConfig.shuffleMcValidators) {
    const prng = new AsyncValidatorSetPRNG(block.workchain, block.shard, catchainSeqno);
    selected = new Array(validatorSet.main);
    for (let i = 0; i < validatorSet.validators.length; i += 1) {
      const j = await prng.nextRanged(i + 1);
      selected[i] = selected[j];
      selected[j] = validatorSet.validators[i];
    }
  }

  if (selected.some((validator) => !validator.adnlAddressHex)) fail("VALIDATOR_ADNL_ADDRESS_REQUIRED");
  const totalWeight = selected.reduce((sum, validator) => sum + BigInt(validator.weight), 0n);
  if (totalWeight <= 0n) fail("EMPTY_SELECTED_WEIGHT");
  return Object.freeze({
    validators: Object.freeze(selected),
    totalWeight: totalWeight.toString(),
    validatorListHashShort: calculateTONValidatorSetHashShort(catchainSeqno, selected),
    catchainSeqno,
    authenticated: false
  });
}

export { parseTONCatchainConfigCell };
