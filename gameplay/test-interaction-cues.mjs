import test from 'node:test';
import assert from 'node:assert/strict';
import {
  videoInteractionHints,
  videoOpeningArrowPlacement,
  videoOpeningGuide,
} from '../cocos-first/assets/scripts/InteractionCuePresentation.ts';

/** 夹具只声明实际工作点与库存，不注入额外动作或更大的交互距离。 */
function stateFixture() {
  return {
    player: { inventory: ['cotton', 'cotton', 'cloth'] },
    stations: [
      {
        id: 'u140',
        active: true,
        stock: 6,
        inputPoint: { x: 5, y: 3, z: 17 },
        outputPoint: { x: 27, y: 3, z: 15 },
      },
      { id: 'u11', active: true, stock: 0, inputPoint: { x: 40, y: 2.5, z: 14.5 } },
      {
        id: 'u145',
        active: true,
        staffPoint: { x: 47, y: 2.5, z: 14 },
        cashPoint: { x: 60, y: 2.5, z: 14.5 },
        cashApproachPoint: { x: 60, y: 0, z: 8 },
      },
    ],
    cashPickups: [{ cashierId: 'u145', value: 3 }],
    ritual: { phase: 'idle' },
  };
}

/** 同一台机器的输入、输出和台上三个操作必须各有持续可读标牌。 */
test('视频五处标牌对应真实业务点和实际物料数量', () => {
  const state = stateFixture();
  const before = structuredClone(state);
  const hints = videoInteractionHints(state, 'mm/unity-egypt1201-video');

  assert.equal(hints.length, 5);

  assert.deepEqual(
    hints.map(/** 核对每处提示仍处在实际业务点，不移动或扩大范围。 */ (hint) => [hint.x, hint.z]),
    [
      [5, 17],
      [27, 15],
      [40, 14.5],
      [47, 14],
      [60, 8],
    ],
  );

  assert.equal(hints[0].text, '投棉 · 背上2');
  assert.equal(hints[1].text, '取布 · 6卷');
  assert.equal(hints[2].text, '放布 · 带1卷');
  assert.equal(hints[3].text, '祭祀处理');
  assert.equal(hints[4].text, '领金币 · 3/300');
  assert.equal(hints[0].y, 1.5);
  assert.equal(hints[2].y, 4);
  assert.equal(hints[4].y, 1.5);
  assert.deepEqual(state, before);
});

/** 作者移动工作点时标牌必须跟随新保存点，不引用旧图上的固定位置。 */
test('提示跟随作者保存的新工作点，旧关完全不出现这组标牌', () => {
  const state = stateFixture();

  state.stations[0].inputPoint.x = 6;
  state.stations[0].outputPoint.z = 16;
  const hints = videoInteractionHints(state, 'mm/unity-egypt1201-video');

  assert.equal(hints[0].x, 6);
  assert.equal(hints[1].z, 16);
  assert.deepEqual(videoInteractionHints(state, 'mm/unity-egypt1201'), []);
  state.stations[0].active = false;
  assert.equal(videoInteractionHints(state, 'mm/unity-egypt1201-video').length, 3);
});

/** 台下领币提示采用新真实站位，上台原金币点仍原样保留，旧场景缺新点时有合理回退。 */
test('台下主领币提示与台上保留工作区互不覆盖', () => {
  const state = stateFixture();
  const altar = state.stations[2];
  const upper = structuredClone(altar.cashPoint);

  let hint = videoInteractionHints(state, 'mm/unity-egypt1201-video').find(
    /** 按稳定业务标识定位主领币牌，不依赖其它标牌的数组顺序。 */
    (entry) => entry.id === 'altar-coin-pickup',
  );

  assert.deepEqual([hint.x, hint.z, hint.y], [60, 8, 1.5]);
  assert.deepEqual(altar.cashPoint, upper);
  delete altar.cashApproachPoint;

  hint = videoInteractionHints(state, 'mm/unity-egypt1201-video').find(
    /** 兼容尚未补台下原生点的旧视频作者场景。 */
    (entry) => entry.id === 'altar-coin-pickup',
  );

  assert.deepEqual([hint.x, hint.z, hint.y], [60, 14.5, 4]);
});

/** 满300只改变视频金币牌，不重复计算钱包、在途币或另一祭台的现金。 */
test('祭祀金币牌未满显示N/300，满300显示MAX，领取后恢复余量', () => {
  const state = stateFixture();

  state.ritual.cashCapacity = 300;
  state.stations[2].cashApproachPoint.z = 13;

  for (const [pending, expected] of [
    [0, '领金币 · 暂无'],
    [299, '领金币 · 299/300'],
    [300, '金币 MAX · 300'],
    [280, '领金币 · 280/300'],
  ]) {
    state.cashPickups = [
      { cashierId: 'u145', value: pending },
      { cashierId: 'u2', value: 999 },
    ].filter(
      /** 实际可领取状态不会保存零金额币，本夹具同样不造零币。 */
      (coin) => coin.value > 0,
    );

    const hint = videoInteractionHints(state, 'mm/unity-egypt1201-video').find(
      /** 稳定标识同时保证新台下点仍从编译位置读取。 */
      (entry) => entry.id === 'altar-coin-pickup',
    );

    assert.equal(hint.text, expected);
    assert.equal(hint.z, 13);
    assert.deepEqual(videoInteractionHints(state, 'mm/unity-egypt1201'), []);
  }
});

/** 正常开局只随真实取货、补货、产棺和拾款推进，首20金币前不可引去开田。 */
test('开局箭头按取布、放布、祭祀与领取、开田四步推进', () => {
  const state = stateFixture();
  const unlocks = [{ id: 'build-142', x: 31, y: 0, z: -11, cost: 20 }];
  const datasetRoot = 'mm/unity-egypt1201-video';

  state.player.inventory = [];
  state.cashPickups = [];
  state.earned = 0;
  state.money = 0;
  state.ritual.sequence = 0;
  state.ritual.completed = 0;

  let guide = videoOpeningGuide(state, datasetRoot, unlocks);

  assert.equal(guide.order, 1);
  assert.equal(guide.id, 'guide:video-opening-take-cloth');
  assert.deepEqual([guide.x, guide.z, guide.y], [27, 15, 0.35]);
  state.player.inventory = ['cloth'];
  guide = videoOpeningGuide(state, datasetRoot, unlocks);
  assert.equal(guide.order, 2);
  assert.equal(guide.id, 'guide:video-opening-stock-cloth');
  assert.deepEqual([guide.x, guide.z, guide.y], [40, 14.5, 2.85]);
  state.player.inventory = [];
  state.stations[1].stock = 1;
  guide = videoOpeningGuide(state, datasetRoot, unlocks);
  assert.equal(guide.order, 3);
  assert.equal(guide.id, 'guide:video-opening-ritual');
  assert.deepEqual([guide.x, guide.z], [47, 14]);
  state.stations[1].stock = 0;
  state.ritual.sequence = 1;
  assert.equal(videoOpeningGuide(state, datasetRoot, unlocks).order, 3);
  state.ritual.completed = 1;
  state.cashPickups = [{ cashierId: 'u145', value: 20 }];
  guide = videoOpeningGuide(state, datasetRoot, unlocks);
  assert.equal(guide.order, 3);
  assert.equal(guide.id, 'guide:video-opening-collect-revenue');
  assert.deepEqual([guide.x, guide.z, guide.y], [60, 8, 0.35]);
  state.earned = 19;
  state.money = 19;
  assert.equal(videoOpeningGuide(state, datasetRoot, unlocks).order, 3);
  state.earned = 20;
  state.money = 0;
  guide = videoOpeningGuide(state, datasetRoot, unlocks);
  assert.equal(guide.order, 4);
  assert.equal(guide.id, 'guide:video-opening-open-field');
  assert.deepEqual([guide.x, guide.z], [31, -11]);
  state.unlockedStages = ['build-142'];
  assert.equal(videoOpeningGuide(state, datasetRoot, unlocks), null);
});

/** 读档以祭祀和领取记录恢复进度，移动作者点及时跟随，旧店无四步引导。 */
test('开局箭头读档不倒退，使用作者点且不污染旧关', () => {
  const state = stateFixture();
  const datasetRoot = 'mm/unity-egypt1201-video';

  state.player.inventory = [];
  state.cashPickups = [];
  state.ritual.sequence = 1;
  state.stations[2].staffPoint.x = 48;
  let saved = JSON.parse(JSON.stringify(state));
  const before = structuredClone(saved);

  assert.equal(videoOpeningGuide(saved, datasetRoot).id, 'guide:video-opening-ritual');
  assert.equal(videoOpeningGuide(saved, datasetRoot).x, 48);
  assert.deepEqual(saved, before);
  saved.ritual.completed = 1;
  saved.stations[2].cashApproachPoint.z = 13;
  saved = JSON.parse(JSON.stringify(saved));
  assert.equal(videoOpeningGuide(saved, datasetRoot).id, 'guide:video-opening-collect-revenue');
  assert.equal(videoOpeningGuide(saved, datasetRoot).z, 13);
  delete saved.ritual;
  saved.earned = 7;
  assert.equal(videoOpeningGuide(saved, datasetRoot).order, 3);
  assert.equal(videoOpeningGuide(saved, 'mm/unity-egypt1201'), null);
  saved.stations.push({ id: 'u142', active: true });
  assert.equal(videoOpeningGuide(saved, datasetRoot), null);
});

/** 黄色SVG原本向下，屏边旋转需分别朝真实目标的上下左右，回到屏内恢复零旋转。 */
test('视频开局屏边箭头沿投影方向夹在安全边界且恢复原世界锚点', () => {
  const viewport = { left: 0, top: 0, right: 1280, bottom: 720 };

  for (const [x, y, expectedRotation, expectedX, expectedY] of [
    [2000, 360, -90, 1240, 360],
    [-200, 360, 90, 40, 360],
    [640, -200, -180, 640, 100],
    [640, 1200, 0, 640, 624],
  ]) {
    const placement = videoOpeningArrowPlacement(x, y, viewport, 1);

    assert.equal(placement.edge, true);
    assert.equal(placement.rotation, expectedRotation);
    assert.equal(placement.x, expectedX);
    assert.equal(placement.y, expectedY);
  }

  const diagonal = videoOpeningArrowPlacement(2000, 1200, viewport, 1);

  assert.equal(diagonal.edge, true);
  assert.equal(diagonal.y, 624);
  assert(diagonal.x > 640 && diagonal.x < 1240);

  assert.deepEqual(videoOpeningArrowPlacement(700, 400, viewport, 1), {
    x: 700,
    y: 400,
    edge: false,
    rotation: 0,
  });

  assert.equal(videoOpeningArrowPlacement(NaN, 400, viewport, 1), null);

  const inset = videoOpeningArrowPlacement(
    2500,
    390,
    { left: 100, top: 30, right: 900, bottom: 750 },
    1.6,
  );

  assert.equal(inset.x, 836);
  assert.equal(inset.y, 390);
  assert.equal(inset.rotation, -90);
});
