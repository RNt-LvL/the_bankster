import test from "node:test";
import assert from "node:assert/strict";
import { getAssetFilterView } from "../lib/asset-filter.ts";

test("all shows TON and a verified USDT balance", () => {
  assert.deepEqual(getAssetFilterView("all", true, true), {
    showTon: true, showUsdt: true, showUnavailableUsdt: false, count: 2,
  });
});

test("stablecoins shows verified USDT only", () => {
  assert.deepEqual(getAssetFilterView("stablecoins", true, true), {
    showTon: false, showUsdt: true, showUnavailableUsdt: false, count: 1,
  });
});

test("provider failure remains visible in stablecoins and all without counting as an asset", () => {
  assert.deepEqual(getAssetFilterView("stablecoins", true, false), {
    showTon: false, showUsdt: false, showUnavailableUsdt: true, count: 0,
  });
  assert.deepEqual(getAssetFilterView("all", true, false), {
    showTon: true, showUsdt: false, showUnavailableUsdt: true, count: 1,
  });
});

test("crypto shows TON only, and no wallet shows no assets", () => {
  assert.deepEqual(getAssetFilterView("crypto", true, true), {
    showTon: true, showUsdt: false, showUnavailableUsdt: false, count: 1,
  });
  assert.deepEqual(getAssetFilterView("all", false, false), {
    showTon: false, showUsdt: false, showUnavailableUsdt: false, count: 0,
  });
});
