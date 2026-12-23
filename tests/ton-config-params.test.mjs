import test from "node:test";
import assert from "node:assert/strict";
import { TON_MAINNET_CONFIG_BOC_BASE64 } from "./fixtures/ton-mainnet-config.js";
import { decodeTONConfigParam, parseTONCatchainConfigCell } from "../tgcloud/lib/ton-config-params.js";
import { parseTONValidatorSetConfigCell } from "../tgcloud/lib/ton-validator-set.js";

test("extracts validator and catchain parameters from a real mainnet config BOC", async () => {
  const validatorsParam = decodeTONConfigParam(TON_MAINNET_CONFIG_BOC_BASE64, 34);
  const validatorSet = await parseTONValidatorSetConfigCell(validatorsParam.boc, validatorsParam.rootIndex);
  assert.ok(validatorSet.total > 0);
  assert.ok(validatorSet.main > 0);
  assert.ok(validatorSet.totalWeight > 0n);
  assert.ok(validatorSet.validators.length >= validatorSet.main);
  assert.ok(validatorSet.utimeUntil > validatorSet.utimeSince);

  const catchainParam = decodeTONConfigParam(TON_MAINNET_CONFIG_BOC_BASE64, 28);
  const catchain = parseTONCatchainConfigCell(catchainParam.boc, catchainParam.rootIndex);
  assert.ok(catchain.version === 1 || catchain.version === 2);
  assert.ok(catchain.mcCatchainLifetime > 0);
  assert.ok(catchain.shardCatchainLifetime > 0);
  assert.ok(catchain.shardValidatorsNum > 0);
});
