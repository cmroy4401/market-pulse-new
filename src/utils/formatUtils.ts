// src/utils/formatUtils.ts

export const formatPrice = (price: number | undefined | null): string => {
  if (price === undefined || price === null || isNaN(price)) return '--';
  return price.toFixed(2);
};

export const compactUnits = (units: number): string => {
  if (units >= 1e7) return `${(units / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`;
  if (units >= 1e5) return `${(units / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`;
  if (units >= 1e3) return `${(units / 1e3).toFixed(1).replace(/\.?0+$/, '')} K`;
  return String(Math.round(units));
};