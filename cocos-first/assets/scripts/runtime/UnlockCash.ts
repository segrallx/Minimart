interface UnlockCashOption {
  available?: boolean;
  complete?: boolean;
  unlocked?: boolean;
  hired?: boolean;
  remaining?: number | null;
  cost?: number;
}

interface UnlockCashSource {
  readonly unlocks: readonly UnlockCashOption[];
  readonly jobs: readonly UnlockCashOption[];
}

interface UnlockCashGame extends UnlockCashSource {
  state: { money: number };
}

/** 汇总当前可建设及招聘地贴的整数余款，忽略未来、完成及无效金额，不抵扣现有钱包。 */
export function currentUnlockCash(game: UnlockCashSource): number {
  let amount = 0;

  for (const options of [game.unlocks, game.jobs]) {
    for (const option of options) {
      if (option.available !== true || option.complete || option.unlocked || option.hired) continue;

      const remaining = option.remaining ?? option.cost;

      if (typeof remaining === 'number' && Number.isFinite(remaining) && remaining > 0)
        amount += Math.floor(remaining);
    }
  }

  return amount;
}

/** 每次点击直接增加当前地贴余款总额，只改钱包，不推进建设、招聘或经营收入统计。 */
export function addUnlockCash(game: UnlockCashGame): number {
  const amount = currentUnlockCash(game);

  if (amount > 0) game.state.money += amount;

  return amount;
}
