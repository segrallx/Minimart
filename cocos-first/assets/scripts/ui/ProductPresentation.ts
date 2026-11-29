export interface ProductPresentation {
  name: string;
  color: string;
  abbr?: string;
}

export interface ProductCatalogHost {
  products?: Record<string, ProductPresentation>;
}

export interface ProductStation {
  id: string;
  kind: string;
  product?: string;
  active?: boolean;
  unlocked?: boolean;
}

const LEGACY_PRODUCTS: Record<string, ProductPresentation> = {
  tomato: { name: '番茄', abbr: '茄', color: '#f15d4b' },
  wheat: { name: '小麦', abbr: '麦', color: '#e7b94b' },
  egg: { name: '鸡蛋', abbr: '蛋', color: '#f4e7ba' },
  milk: { name: '牛奶', abbr: '奶', color: '#dceeff' },
  sauce: { name: '番茄酱', abbr: '酱', color: '#df4938' },
  flour: { name: '面粉', abbr: '粉', color: '#e7d6ae' },
  bread: { name: '面包', abbr: '包', color: '#bd7a34' },
};

/** 商品名与颜色优先取当前场景目录，普通版旧入口仍保留原缩写，未知商品只显示真实键。 */
export function productPresentation(
  game: ProductCatalogHost | null | undefined,
  id = '',
): ProductPresentation {
  const legacy = LEGACY_PRODUCTS[id];
  const product = game?.products?.[id];
  const name = product?.name || legacy?.name || id || '设施';

  return {
    name,
    color: product?.color || legacy?.color || '#bbbbbb',
    abbr: product?.abbr || legacy?.abbr || (id ? Array.from(name)[0] : '店') || '店',
  };
}

/** 每种作物只列首块真实田地，按商品目录分组，不把新版设施标识猜成 tomato1 或 wheat1。 */
export function representativeStations<T extends ProductStation>(stations: T[]): T[] {
  const crops = new Map<string, T>();

  for (const station of stations) {
    if (station.kind !== 'plant') continue;

    const product = station.product || station.id;
    const current = crops.get(product);
    const active = station.active !== false && station.unlocked !== false;
    const currentActive = current && current.active !== false && current.unlocked !== false;

    if (!current || (!currentActive && active)) crops.set(product, station);
  }

  return stations.filter(
    /** 保留全部加工和货架设施，同类田地只保留第一个可用于导航的代表。 */
    (station) => {
      if (station.kind !== 'plant') return true;

      const product = station.product || station.id;

      return crops.get(product) === station;
    },
  );
}

/** 为任意场景的商品寻找已开放生产设施，不维护一份可能与 Editor 布局分离的固定源 ID。 */
export function productSource<T extends ProductStation>(stations: T[], product: string): T | null {
  return (
    stations.find(
      /** 仅生产端可作为取货导航目标，货架和收银台不作为商品产地。 */
      (station) =>
        station.product === product &&
        station.kind !== 'shelf' &&
        station.kind !== 'cashier' &&
        station.active !== false &&
        station.unlocked !== false,
    ) || null
  );
}
