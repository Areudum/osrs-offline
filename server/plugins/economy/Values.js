/**
 * One value scale (custom): what an item is worth in coins, so reward tables across the game can
 * be compared. GE price for tradeables, data/values.json for custom and untradeable items (which
 * wins when both exist, as those are set on purpose). valueOf(id, amount) for a stack.
 */
const path = require("path");
const DATA = require("./data/values.json");

let prices = null;
function geTable() {
  if (!prices) {
    try {
      prices = require(path.resolve(__dirname, "../../data/definitions/item-prices.json")).data ?? {};
    } catch {
      prices = {};
    }
  }
  return prices;
}

/** Coins one of `itemId` is worth, or null when nothing says. */
function unitValue(itemId) {
  const own = DATA.items[String(itemId)];
  if (own) return own.value;
  const quote = geTable()[String(itemId)];
  if (!quote) return null;
  return Math.max(Number(quote.high) || 0, Number(quote.low) || 0) || null;
}

const valueOf = (itemId, amount = 1) => (unitValue(itemId) ?? 0) * amount;

module.exports = { DATA, unitValue, valueOf };
