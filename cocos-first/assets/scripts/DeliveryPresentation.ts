interface NativeDeliveryTween {
  duration: number;
  delay: number;
  easeEnum: number;
}

export interface DeliveryPresentationData {
  awayVector: number[];
  departureTween: NativeDeliveryTween;
  returnTween: NativeDeliveryTween;
}

/** 按原 DOTween 的 InCirc/OutCirc 枚举求进度，保留车辆出程加速与回程减速。 */
function deliveryEase(progress: number, easeEnum: number): number {
  const t = Math.max(0, Math.min(1, progress));

  if (easeEnum === 20) return 1 - Math.sqrt(Math.max(0, 1 - t * t));

  if (easeEnum === 21) return Math.sqrt(Math.max(0, 1 - (t - 1) ** 2));

  throw new Error('Unsupported native delivery ease: ' + easeEnum);
}

/** 只计算原车模型的位移与显隐，生产货量、路边库存及循环时钟继续由 Game 管理。 */
export function deliveryMotion(
  data: DeliveryPresentationData,
  station: { deliveryPhase?: string; deliveryPhaseClock?: number },
): { visible: boolean; moving: boolean; offset: number[] } {
  const phase = station.deliveryPhase;
  const moving = phase === 'departure' || phase === 'return';
  let away = phase === 'producing' ? 1 : 0;

  if (moving) {
    const tween = phase === 'departure' ? data.departureTween : data.returnTween;
    const t = ((station.deliveryPhaseClock || 0) - tween.delay) / tween.duration;
    const progress = deliveryEase(t, tween.easeEnum);

    away = phase === 'departure' ? progress : 1 - progress;
  }

  return {
    visible: phase !== 'producing',
    moving,
    offset: data.awayVector.map(
      /** 将原父空间的离场位移按同一进度缩放，保持编辑后的设施变换只在外层应用一次。 */
      (value) => value * away,
    ),
  };
}
