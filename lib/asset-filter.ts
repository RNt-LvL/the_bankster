export type AssetFilter = "all" | "stablecoins" | "crypto";

export type AssetFilterView = {
  showTon: boolean;
  showUsdt: boolean;
  showUnavailableUsdt: boolean;
  /** Number of verified assets shown; unavailable provider rows are not counted. */
  count: number;
};

export function getAssetFilterView(
  filter: AssetFilter,
  hasTonAccount: boolean,
  hasUsdtBalance: boolean
): AssetFilterView {
  if (!hasTonAccount) {
    return { showTon: false, showUsdt: false, showUnavailableUsdt: false, count: 0 };
  }

  const showTon = filter !== "stablecoins";
  const showUsdt = filter !== "crypto" && hasUsdtBalance;
  const showUnavailableUsdt = filter !== "crypto" && !hasUsdtBalance;

  return {
    showTon,
    showUsdt,
    showUnavailableUsdt,
    count: Number(showTon) + Number(showUsdt),
  };
}
