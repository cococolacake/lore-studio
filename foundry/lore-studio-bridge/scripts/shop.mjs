// Shop sales from Lore Studio: hand an item to a character (or the party's group sheet) and take the price from their coins.
const WORTH = { pp: 1000, gp: 100, ep: 50, sp: 10, cp: 1 };      // in copper
const COINS = Object.keys(WORTH);

const purse = (actor) => Object.fromEntries(COINS.map((c) => [c, Math.max(0, Math.floor(Number(actor.system?.currency?.[c]) || 0))]));
export const worth = (coins) => COINS.reduce((sum, c) => sum + (coins[c] || 0) * WORTH[c], 0);

/**
 * Pay `cost` copper out of a purse. Coins are spent smallest first, so nobody's platinum is broken for a loaf of bread;
 * when the small coins don't cover it, one bigger coin is broken and the change comes back in gold, silver and copper.
 * A purse that can't cover the cost is emptied. Returns {coins: what's left, paid}.
 */
export function pay(coins, cost) {
  const left = { ...coins };
  let owed = Math.min(Math.max(0, Math.floor(cost)), worth(coins));
  const paid = owed;
  for (const c of [...COINS].reverse()) {
    const n = Math.min(left[c], Math.floor(owed / WORTH[c]));
    left[c] -= n;
    owed -= n * WORTH[c];
  }
  if (owed > 0) {
    const big = [...COINS].reverse().find((c) => left[c] > 0 && WORTH[c] > owed);
    left[big] -= 1;
    let change = WORTH[big] - owed;
    for (const c of ["gp", "sp", "cp"]) {
      left[c] += Math.floor(change / WORTH[c]);
      change %= WORTH[c];
    }
  }
  return { coins: left, paid };
}

const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/** The item to hand over: one in the world with this name, else one in an item compendium, else a plain new one. */
async function findItem(name, cost) {
  const world = game.items?.find((i) => sameName(i.name, name));
  if (world) return { data: world.toObject(), from: "world" };
  for (const pack of game.packs?.filter((p) => p.documentName === "Item") || []) {
    const hit = (await pack.getIndex()).contents.find((i) => sameName(i.name, name));
    if (hit) return { data: (await pack.getDocument(hit._id)).toObject(), from: pack.title };
  }
  const gp = cost != null && cost % 100 === 0;
  return { data: { name, type: "loot", system: { quantity: 1, price: cost == null ? {} : { value: gp ? cost / 100 : cost, denomination: gp ? "gp" : "cp" } } }, from: "new" };
}

export const shopHandlers = {
  /** Who can buy: the players' characters and any group (party) sheets, with what they can spend, in copper. */
  async buyers() {
    return game.actors.contents.filter((a) => a.type === "group" || (a.type === "character" && a.hasPlayerOwner))
      .map((a) => ({ id: a.id, name: a.name, group: a.type === "group", funds: worth(purse(a)) }));
  },
  /** a: {buyer, name, cost} with cost in copper, or null to take no payment. */
  async sell_item(a) {
    const actor = game.actors.get(a.buyer);
    if (!actor) throw new Error("That buyer isn't in this world.");
    const cost = a.cost == null ? null : Math.max(0, Math.floor(Number(a.cost) || 0));
    const { data, from } = await findItem(a.name, cost);
    const had = actor.items.find((i) => sameName(i.name, data.name) && i.type === data.type && typeof i.system?.quantity === "number");
    if (had) await had.update({ "system.quantity": had.system.quantity + 1 });
    else {
      delete data._id;
      data.system = { ...data.system, quantity: 1 };
      await actor.createEmbeddedDocuments("Item", [data]);
    }
    const { coins, paid } = pay(purse(actor), cost || 0);
    if (paid) await actor.update({ "system.currency": coins });
    return { buyer: actor.name, item: data.name, from, paid, short: (cost || 0) - paid };
  },
};
