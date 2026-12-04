/** 货币既可能是钱包数值，也可能来自旧档物件标识或自定义元数据，所有丢弃入口均须保留。 */
export function isCurrencyInventoryProduct(
  product: string,
  catalog: Record<string, unknown>,
): boolean {
  const definition = catalog[product] as { isCurrency?: boolean; currency?: boolean } | undefined;

  return (
    ['coin', 'coins', 'cash', 'money', 'gold'].includes(product.toLowerCase()) ||
    definition?.isCurrency === true ||
    definition?.currency === true
  );
}
