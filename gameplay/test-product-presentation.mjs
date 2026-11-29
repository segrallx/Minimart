import assert from 'node:assert/strict';
import test from 'node:test';
import {
  productPresentation,
  productSource,
  representativeStations,
} from '../cocos-first/assets/scripts/ui/ProductPresentation.ts';

test(
  'new catalogs provide names and colors while legacy abbreviations and unknown keys remain safe',
  /** 验证新版商品由当前目录提供展示字段，旧入口兼容且未知键不会冒充番茄。 */ () => {
    const catalog = {
      products: {
        waterBottle: { name: '目录中的瓶装水', color: '#123456' },
        ketchup: { name: '目录中的独立商品78', color: '#654321' },
        sauce: { name: '目录中的独立商品3', color: '#fedcba' },
      },
    };

    assert.equal(productPresentation(catalog, 'waterBottle').name, '目录中的瓶装水');
    assert.equal(productPresentation(catalog, 'waterBottle').color, '#123456');

    assert.notEqual(
      productPresentation(catalog, 'ketchup').name,
      productPresentation(catalog, 'sauce').name,
    );

    assert.equal(productPresentation(undefined, 'tomato').abbr, '茄');
    assert.equal(productPresentation(undefined, 'egg').abbr, '蛋');
    assert.equal(productPresentation(catalog, 'unknown-object').name, 'unknown-object');
    assert.equal(productPresentation(catalog).abbr, '店');
  },
);

test(
  'navigation derives actual production sources and crop representatives from authored stations',
  /** 验证任意可编辑设施标识都能按商品寻源，关闭设施和货架不会被当作产地。 */ () => {
    const stations = [
      { id: 'closed-source', product: 'waterBottle', kind: 'machine', active: false },
      { id: 'water-shelf', product: 'waterBottle', kind: 'shelf', active: true },
      { id: 'edited-water-source', product: 'waterBottle', kind: 'machine', active: true },
      { id: 'tomato1', product: 'tomato', kind: 'plant', active: true },
      { id: 'tomato2', product: 'tomato', kind: 'plant', active: true },
      { id: 'wheat1', product: 'wheat', kind: 'plant', active: true },
      { id: 'wheat11', product: 'wheat', kind: 'plant', active: true },
      { id: 'authored-carrot-locked', product: 'carrot', kind: 'plant', active: false },
      { id: 'authored-carrot-a', product: 'carrot', kind: 'plant', active: true },
      { id: 'authored-carrot-b', product: 'carrot', kind: 'plant', active: true },
    ];

    assert.equal(productSource(stations, 'waterBottle')?.id, 'edited-water-source');
    assert.equal(productSource(stations, 'missing'), null);

    assert.deepEqual(
      representativeStations(stations).map(
        /** 仅比较身份，避免测试依赖未涉及的设施状态字段。 */ (station) => station.id,
      ),
      [
        'closed-source',
        'water-shelf',
        'edited-water-source',
        'tomato1',
        'wheat1',
        'authored-carrot-a',
      ],
    );
  },
);
