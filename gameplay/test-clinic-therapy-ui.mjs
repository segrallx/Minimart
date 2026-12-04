import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(
  new URL('../cocos-first/assets/scripts/Hud.ts', import.meta.url),
  'utf8',
);

const styles = readFileSync(
  new URL('../cocos-first/assets/scripts/ui/HudStyles.ts', import.meta.url),
  'utf8',
);

const exports = {};

vm.runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText,
  {
    exports,
    /** 界面测试只执行弹层方法，资源和商品查询无需启动引擎或加载素材。 */
    require: () => ({}),
    /** 同步执行插入后的聚焦，使测试覆盖真实弹层焦点交接而不等待浏览器帧。 */
    setTimeout: (callback) => callback(),
  },
);

/** 用可观察的弹层和按钮执行真实 HUD 方法，业务选择仍通过统一 action 入口发出。 */
function fixture(pending = { id: 'clinic-room-01' }) {
  const hud = Object.create(exports.Hud.prototype);
  const overlay = { hidden: true, dataset: {} };
  const attrs = {};
  const actions = [];
  const focused = [];

  const buttons = ['acupuncture', 'mummy'].map(
    /** 两个按钮保留各自疗法数据和聚焦记录，检查同权选择及键盘循环。 */ (therapy) => ({
      dataset: { clinicRoom: pending?.id, therapy },
      /** 记录当前聚焦疗法，避免把 DOM 替换当成焦点正确。 */
      focus() {
        focused.push(therapy);
      },
    }),
  );

  const dialog = {
    /** 保留可访问名称的关联，验证标题能被读屏识别。 */
    setAttribute(name, value) {
      attrs[name] = value;
    },
    /** 关闭后清理临时关联，避免影响其他游戏弹窗。 */
    removeAttribute(name) {
      delete attrs[name];
    },
    /** 两个疗法都可用，焦点查询不包含背景设置按钮。 */
    querySelectorAll() {
      return buttons;
    },
  };

  let writes = 0;

  const content = {
    /** 统计实际重建次数，持续帧不能打断玩家正在操作的选项。 */
    set innerHTML(value) {
      this.value = value;
      writes++;
    },
    /** 返回真实生成的按钮内容和房号标题。 */
    get innerHTML() {
      return this.value;
    },
  };

  hud.axis = { x: 1, z: 1 };
  hud.game = { clinicSystem: { pendingTherapyChoice: pending } };

  hud.handlers = {
    /** 模拟主组件同步完成合法选择，HUD 不直接写房态或扣费。 */
    action(name, payload) {
      actions.push({ name, payload });
      hud.game.clinicSystem.pendingTherapyChoice = null;
    },
  };

  hud.hideUpgrades = /** 其他面板没有内容，本夹具只验证治疗弹窗。 */ () => {};

  hud.setMenu = /** 背景菜单的收起不影响待选业务状态。 */ () => {};

  hud.q = /** 提供生产方法使用的弹层、内容和真实聚焦按钮引用。 */ (selector) =>
    selector === '.mm-overlay'
      ? overlay
      : selector === '.mm-dialog-content'
        ? content
        : selector === '.mm-dialog'
          ? dialog
          : buttons[0];

  /** 通过实际按钮委托入口选择，验证背景命令和非法房号无法绕过。 */
  function click(dataset) {
    hud.onClick({ target: { /** 返回本次点击的按钮。 */ closest: () => ({ dataset }) } });
  }

  return {
    hud,
    overlay,
    content,
    attrs,
    actions,
    focused,
    buttons,
    click,
    /** 读取弹层真实内容重建次数，持续帧不得重复替换按钮。 */
    writes: () => writes,
  };
}

test(
  '新房二选弹窗只在房间变化时建立，旧房无待选时不弹',
  /** 覆盖连续刷新、房号、相同样式选项和关闭后的输入恢复。 */ () => {
    const f = fixture();

    assert.equal(f.hud.syncClinicTherapyChoice(), true);
    assert.equal(f.overlay.dataset.kind, 'clinic-therapy');
    assert.equal(f.hud.blocksInput, true);
    assert.match(f.content.innerHTML, /为01房选择疗法/);
    assert.match(f.content.innerHTML, /针灸疗法/);
    assert.match(f.content.innerHTML, /木乃伊疗法/);
    assert.doesNotMatch(f.content.innerHTML, /收费|没有区别|data-cmd="dismiss"|mm-primary/);
    assert.equal(f.attrs['aria-labelledby'], 'mm-clinic-therapy-title');
    assert.equal(f.hud.axis.x, 0);
    assert.equal(f.hud.axis.z, 0);
    f.hud.syncClinicTherapyChoice();
    assert.equal(f.writes(), 1);
    assert.deepEqual(f.focused, ['acupuncture']);

    const old = fixture(null);

    assert.equal(old.hud.syncClinicTherapyChoice(), false);
    assert.equal(old.overlay.hidden, true);
    assert.equal(old.writes(), 0);
  },
);

test(
  '二种疗法均经统一动作提交，背景关闭和伪造房号不触发动作',
  /** 两个选项均只提交名称，不含金币字段；确认成功后才解除弹层阻塞。 */ () => {
    for (const therapy of ['acupuncture', 'mummy']) {
      const f = fixture();

      f.hud.syncClinicTherapyChoice();
      f.click({ cmd: 'dismiss' });
      f.click({ cmd: 'settings' });
      f.click({ clinicRoom: 'clinic-room-06', therapy });
      f.click({ clinicRoom: 'clinic-room-01', therapy: 'other' });
      f.hud.closeOverlay();
      assert.equal(f.actions.length, 0);
      assert.equal(f.hud.blocksInput, true);
      f.click({ clinicRoom: 'clinic-room-01', therapy });
      assert.equal(f.actions.length, 1);
      assert.equal(f.actions[0].name, 'clinic-therapy');
      assert.equal(f.actions[0].payload.roomId, 'clinic-room-01');
      assert.equal(f.actions[0].payload.therapy, therapy);
      assert.deepEqual(Object.keys(f.actions[0].payload).sort(), ['roomId', 'therapy']);
      assert.equal(f.overlay.hidden, true);
      assert.equal(f.hud.blocksInput, false);
      assert.equal(f.attrs['aria-labelledby'], undefined);
    }
  },
);

test(
  '并行建房依次选择，动作拒绝时保留当前房弹层',
  /** 主组件未消除待选表示选择未成功；HUD 不自行假定成功而跳过房间。 */ () => {
    const f = fixture();

    f.hud.syncClinicTherapyChoice();

    f.hud.handlers.action = /** 本次模拟核心拒绝，待选房保持不变。 */ () => {};

    f.click({ clinicRoom: 'clinic-room-01', therapy: 'mummy' });
    assert.equal(f.overlay.hidden, false);
    assert.equal(f.writes(), 1);
    f.hud.game.clinicSystem.pendingTherapyChoice = { id: 'clinic-room-02' };
    f.hud.syncClinicTherapyChoice();
    assert.match(f.content.innerHTML, /为02房选择疗法/);
    assert.equal(f.overlay.dataset.clinicRoom, 'clinic-room-02');
    assert.equal(f.writes(), 2);
  },
);

test(
  '疗法弹窗拦截退出和移动按键，Tab在两个选项间循环',
  /** 后退和方向键不会冒泡至角色输入，首尾焦点不能移到背景设置。 */ () => {
    const f = fixture();

    f.hud.syncClinicTherapyChoice();

    for (const [key, target, shiftKey, expected] of [
      ['Escape', f.buttons[0], false, null],
      ['ArrowUp', f.buttons[0], false, null],
      ['Tab', f.buttons[1], false, 'acupuncture'],
      ['Tab', f.buttons[0], true, 'mummy'],
      ['Tab', {}, false, 'acupuncture'],
    ]) {
      let prevented = false;
      let stopped = false;

      assert.equal(
        f.hud.handleClinicTherapyKeydown({
          key,
          target,
          shiftKey,
          /** 记录浏览器默认退出或焦点移动是否被拦住。 */
          preventDefault() {
            prevented = true;
          },
          /** 记录移动按键是否被封在 HUD 内。 */
          stopPropagation() {
            stopped = true;
          },
        }),
        true,
      );

      assert(stopped);
      assert.equal(prevented, key !== 'ArrowUp');

      if (expected) assert.equal(f.focused.at(-1), expected);
    }

    assert.equal(f.hud.blocksInput, true);
  },
);

test(
  '390竖屏沿用自适应弹窗，疗法选项拥有足够触控面积间距与可见焦点',
  /** 固定核对用于本组件的布局约束，浏览器截图由整合验收另行核验。 */ () => {
    assert.match(styles, /width: min\(430px, calc\(100vw - 40px\)\)/);
    assert.match(styles, /\.mm-clinic-therapy-options\s*\{[^}]*minmax\(0, 1fr\)[^}]*gap: 12px/s);
    assert.match(styles, /\.mm-clinic-therapy-options button\s*\{[^}]*min-height: 64px/s);
    assert.match(styles, /\.mm-clinic-therapy-options button:focus-visible/);
    assert.match(styles, /#mm-hud button:focus-visible\s*\{[^}]*outline: 3px solid/s);
  },
);
