import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MenuItem } from '../../core/api/generated/model';
import { canOrderItem, firstPrice, isVegSelection, vegetarianMenuItem } from './menu-policy';

const dish: MenuItem = {
  id: 'item', categoryId: 'category', name: 'Test', description: null, imageUrl: null, pricePaise: 1000,
  isVeg: true, inStock: true, isActive: true, isBestseller: false, maxPerOrder: 5,
  variants: [
    { id: 'small', name: 'Small', pricePaise: 1000, isDefault: true, inStock: false },
    { id: 'large', name: 'Large', pricePaise: 1500, isDefault: false, inStock: true },
  ],
  addonGroups: [{
    id: 'choice', name: 'Choice', minSelect: 1, maxSelect: 1, addons: [
      { id: 'vegetable', name: 'Vegetable', pricePaise: 0, isVeg: true, inStock: false },
      { id: 'meat', name: 'Meat', pricePaise: 150, isVeg: false, inStock: true },
    ],
  }],
};

describe('customer menu', () => {
  it('never reintroduces meat to satisfy required groups in Veg Mode', () => {
    const veg = vegetarianMenuItem(dish);
    assert.equal(canOrderItem(dish), true);
    assert.equal(canOrderItem(veg), false);
    assert.deepEqual(veg.addonGroups[0].addons.map((a) => a.id), ['vegetable']);
    assert.equal(dish.addonGroups[0].addons.length, 2);
  });
  it('allows a dish when its only non-veg group is optional', () => {
    const original = dish.addonGroups[0];
    const veg = vegetarianMenuItem({ ...dish, addonGroups: [{ ...original, minSelect: 0, addons: [original.addons[1]] }] });
    assert.deepEqual(veg.addonGroups, []);
    assert.equal(canOrderItem(veg), true);
  });
  it('uses the lowest available price and rejects all sold-out variants', () => {
    assert.equal(firstPrice(dish), 1500);
    assert.equal(canOrderItem({ ...dish, variants: [dish.variants[0]] }), false);
    assert.equal(canOrderItem({ ...dish, isActive: false }), false);
  });
  it('classifies mixed selections and unknown add-ons conservatively', () => {
    assert.equal(isVegSelection(dish, ['vegetable']), true);
    assert.equal(isVegSelection(dish, ['meat']), false);
    assert.equal(isVegSelection(dish, ['missing']), false);
    assert.equal(isVegSelection({ ...dish, isVeg: false }, []), false);
  });
});
