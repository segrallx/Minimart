'use strict';

const PACKAGE = 'minimart-interaction-editor';
const EVENTS = ['selection:select', 'selection:unselect', 'scene:ready'];
let timer = null;
let retryTimer = null;
let running = false;
let repeat = false;
let loaded = false;

/** 所有节点查询与显示操作交给场景进程，不读写场景文件。 */
function sceneMethod(method, args = []) {
  return Editor.Message.request('scene', 'execute-scene-script', {
    name: PACKAGE,
    method,
    args,
  });
}

/** 比较选择列表，避免把普通高亮刷新变成持续重新选中或打断用户拖动。 */
function sameSelection(first, second) {
  return (
    first.length === second.length &&
    first.every(
      /** 选择顺序也保留主选中节点的原生语义。 */
      (uuid, index) => uuid === second[index],
    )
  );
}

/** 根据真实选择切换可视化；点击显示子网格时提升到可编辑业务节点。 */
async function refresh() {
  const selection = [...Editor.Selection.getSelected('node')];
  const result = await sceneMethod('syncSelection', [selection]);

  // 场景消息返回前用户可能已经换选或开始多选，旧结果不能重新选中上一设施。
  if (!sameSelection(selection, Editor.Selection.getSelected('node'))) return result;

  if (result?.selection && !sameSelection(selection, result.selection)) {
    Editor.Selection.clear('node');

    for (const uuid of result.selection) Editor.Selection.select('node', uuid);
  }

  return result;
}

/** 合并同一轮选择通知，场景重编译期间安静等待下一次刷新。 */
async function refreshInBackground() {
  if (!loaded) return;

  if (running) {
    repeat = true;

    return;
  }

  running = true;

  try {
    await refresh();
  } catch {
    // 切场景、重载脚本或预览初始化时场景脚本短暂不可用；常驻重试会恢复当前选择。
  } finally {
    running = false;

    if (repeat) {
      repeat = false;
      scheduleRefresh();
    }
  }
}

/** 选择广播连发时只保留一次刷新，尽快把点击的显示网格转为真实点位选择。 */
function scheduleRefresh() {
  if (!loaded || timer) return;

  timer = setTimeout(
    /** 清空句柄后再执行，允许后续通知安排下一轮刷新。 */
    () => {
      timer = null;
      void refreshInBackground();
    },
    0,
  );
}

exports.methods = {
  refresh,

  /** 返回当前设施及颜色图例，供真实编辑器验收而不依赖截图猜测。 */
  async inspect() {
    return sceneMethod('inspect');
  },

  /** 以稳定设施 ID 定位原生父节点，便于工具与菜单外部调用选择验收。 */
  async selectFacility(stationId) {
    const state = await sceneMethod('inspect');

    const facility = state.facilities.find(
      /** 只匹配当前场景设施，避免跨场景同名节点混用。 */
      (entry) => entry.stationId === stationId,
    );

    if (!facility) throw new Error(`当前场景没有设施：${stationId}`);

    Editor.Selection.clear('node');
    Editor.Selection.select('node', facility.nodeUuid);

    return refresh();
  },
};

/** 自动监听原生选择事件；定时刷新仅补偿脚本热重载与场景恢复。 */
exports.load = function load() {
  loaded = true;

  for (const event of EVENTS) Editor.Message.addBroadcastListener(event, scheduleRefresh);

  retryTimer = setInterval(scheduleRefresh, 1000);
  scheduleRefresh();
};

/** 卸载时清除所有监听及编辑高亮，不改变作者节点坐标或保存资源。 */
exports.unload = function unload() {
  loaded = false;

  for (const event of EVENTS) Editor.Message.removeBroadcastListener(event, scheduleRefresh);

  clearTimeout(timer);
  clearInterval(retryTimer);
  timer = null;
  retryTimer = null;

  void sceneMethod('hideAll').catch(
    /** 场景进程可能与扩展同时卸载，此时没有仍可显示的视口。 */
    () => {},
  );
};
