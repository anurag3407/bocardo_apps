import type { MenuItem } from '../../core/api/generated/model';

/** Do not silently bring back a meat option to satisfy a required choice in Veg Mode. */
export function vegetarianMenuItem(item: MenuItem): MenuItem {
  const addonGroups = item.addonGroups
    .map((group) => {
      const addons = group.addons.filter((a) => a.isVeg);
      return { ...group, addons, maxSelect: Math.min(group.maxSelect, addons.length) };
    })
    .filter((group) => group.minSelect > 0 || group.addons.length > 0);
  return { ...item, addonGroups };
}

export function canOrderItem(item: MenuItem) {
  return item.isActive && item.inStock
    && (!item.variants.length || item.variants.some((v) => v.inStock))
    && item.addonGroups.every((g) => g.minSelect <= g.maxSelect && g.addons.filter((a) => a.inStock).length >= g.minSelect);
}

export function firstPrice(item: MenuItem) {
  const options = item.variants.filter((v) => v.inStock);
  return options.length ? Math.min(...options.map((v) => v.pricePaise)) : item.pricePaise;
}

export function isVegSelection(item: MenuItem, addonIds: string[]) {
  const veg = new Set(item.addonGroups.flatMap((g) => g.addons.filter((a) => a.isVeg).map((a) => a.id)));
  return item.isVeg && addonIds.every((id) => veg.has(id));
}
