/** 过期预警只对应真实持物索引和旧金币数量，不影响角色、HUD或新拿到的货。 */
export interface CarryWarning {
  cash: number;
  products: Record<string, number>;
  itemIndices: number[];
}

/** 以模拟时间维持六次每秒的显隐节拍，暂停与读档不使用另一套墙钟。 */
export function decayBlinkVisible(time: number): boolean {
  return Math.floor(time * 6) % 2 === 0;
}

/** 按每片代表的真实金额标出旧币，只有和过期金额相交的币片闪烁。 */
export function walletWarningIndices(values: number[], warningCash: number): Set<number> {
  const indices = new Set<number>();
  let remaining = Math.max(0, warningCash);

  for (let index = 0; index < values.length && remaining > 0; index++) {
    indices.add(index);
    remaining -= values[index];
  }

  return indices;
}

/** 员工用购物气泡索要未到账金币，近处台词单独显示，不能覆盖数量或提前认定飞币到账。 */
export function dynamicActorHints(state: any, coinIcon: string): any[] {
  const labels: any[] = [];

  for (const worker of state.workers || []) {
    const fatigue = worker.fatigue;

    if (!fatigue?.resting) continue;

    labels.push({
      id: worker.id,
      kind: 'worker-wage',
      x: worker.x,
      z: worker.z,
      y: 10.5,
      icon: coinIcon,
      product: 'cash',
      text: String(Math.max(0, (fatigue.wage ?? 20) - (fatigue.arrived ?? fatigue.paid ?? 0))),
      speech: fatigue.speechUntil > state.time ? '给我金币。。。' : '',
      patience: null,
    });
  }

  for (const thief of state.thieves || []) {
    if (thief.phase !== 'surprised' && !(thief.surprisedUntil > state.time)) continue;

    labels.push({
      id: thief.id,
      kind: 'thief-alert',
      x: thief.x,
      z: thief.z,
      y: 9.5,
      text: '!',
      patience: null,
    });
  }

  return labels;
}
