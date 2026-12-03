export interface ReconstructionScene {
  id: string;
  title: string;
  sceneName: string;
  datasetRoot: string;
  /** 截图对应的新关卡在运行时读取独立原版坐标与模型包。 */
  archiveLayout?: boolean;
  saveKey: string;
  qaSaveKey: string;
  qaHistoryKey: string;
}

export interface ReconstructionSaveSlot {
  saveKey: string;
  qaHistoryKey: string;
  automaticRun: boolean;
  unlockEditor: boolean;
}

/** 编排试玩按场景、方案和单次试玩隔离，既不触碰正式档也不启动自动通关。 */
export function reconstructionSaveSlot(
  scene: ReconstructionScene,
  search: string,
): ReconstructionSaveSlot {
  const params = new URLSearchParams(search);

  if (params.get('qaSlot') === 'unlock-editor') {
    const plan = encodeURIComponent(params.get('plan') || 'draft');
    const run = encodeURIComponent(params.get('run') || 'manual');
    const suffix = `:unlock-editor:${plan}:${run}`;

    return {
      saveKey: scene.saveKey + suffix,
      qaHistoryKey: scene.qaHistoryKey + suffix,
      automaticRun: false,
      unlockEditor: true,
    };
  }

  const automaticRun = params.get('qaSlot') === 'full-run';

  return {
    saveKey: automaticRun ? scene.qaSaveKey : scene.saveKey,
    qaHistoryKey: scene.qaHistoryKey,
    automaticRun: automaticRun && !scene.archiveLayout,
    unlockEditor: false,
  };
}

/** 场景入口只记录身份与存档隔离；经营、地形和资源内容仍由对应 Editor 场景提供。 */
export const SCENE_CATALOG: readonly ReconstructionScene[] = [
  {
    id: 'store01-classic',
    title: '第1店 · 普通版',
    sceneName: 'Store01_Classic',
    datasetRoot: 'mm',
    saveKey: 'mm-cocos-first-v2-apk',
    qaSaveKey: 'mm-cocos-first-qa-full-run',
    qaHistoryKey: 'mm-full-run-history',
  },
  {
    id: 'store01-big',
    title: '第1店 · 大店版',
    sceneName: 'Store01_Big',
    datasetRoot: 'mm/big-store1',
    saveKey: 'mm-cocos-store01-big-v1',
    qaSaveKey: 'mm-cocos-store01-big-qa-full-run',
    qaHistoryKey: 'mm-store01-big-full-run-history',
  },
  {
    id: 'store03-portrait',
    title: '竖屏',
    sceneName: 'Store03_Portrait',
    datasetRoot: 'mm/store03',
    archiveLayout: true,
    saveKey: 'mm-cocos-store03-portrait-v1',
    qaSaveKey: 'mm-cocos-store03-portrait-qa-v1',
    qaHistoryKey: 'mm-store03-portrait-history',
  },
  {
    id: 'store13-cross',
    title: '十字超市',
    sceneName: 'Store13_Cross',
    datasetRoot: 'mm/store13',
    archiveLayout: true,
    saveKey: 'mm-cocos-store13-cross-v1',
    qaSaveKey: 'mm-cocos-store13-cross-qa-v1',
    qaHistoryKey: 'mm-store13-cross-history',
  },
  {
    id: 'wenxiong1',
    title: '文兄关1',
    sceneName: 'Store01_Wenxiong',
    datasetRoot: 'mm/wenxiong1',
    saveKey: 'mm-cocos-wenxiong1-v1',
    qaSaveKey: 'mm-cocos-wenxiong1-qa-v1',
    qaHistoryKey: 'mm-wenxiong1-history',
  },
  {
    id: 'yiquan1',
    title: '一权关1',
    sceneName: 'Store01_Yiquan',
    datasetRoot: 'mm/yiquan1',
    saveKey: 'mm-cocos-yiquan1-v1',
    qaSaveKey: 'mm-cocos-yiquan1-qa-v1',
    qaHistoryKey: 'mm-yiquan1-history',
  },
  {
    id: 'unity-egypt1201-video',
    title: '木乃伊广告 · 节奏还原',
    sceneName: 'Store1201_Video',
    datasetRoot: 'mm/unity-egypt1201-video',
    saveKey: 'mm-unity-egypt1201-video-v1',
    qaSaveKey: 'mm-unity-egypt1201-video-qa-v1',
    qaHistoryKey: 'mm-unity-egypt1201-video-history',
  },
  {
    id: 'unity-egypt1201',
    title: '埃及 1201 · Unity 复刻',
    sceneName: 'Store1201_Egypt',
    datasetRoot: 'mm/unity-egypt1201',
    saveKey: 'mm-unity-egypt1201-v1',
    qaSaveKey: 'mm-unity-egypt1201-qa-v1',
    qaHistoryKey: 'mm-unity-egypt1201-history',
  },
];

/** 只接受已登记的入口标识，避免把任意 URL 参数当成 Creator 场景名称加载。 */
export function reconstructionScene(id: unknown): ReconstructionScene | undefined {
  return SCENE_CATALOG.find(
    /** 按稳定入口标识匹配，场景重命名不改变外部分享链接。 */
    (scene) => scene.id === id,
  );
}

/** URL 显式选择优先；Editor 直接打开新场景时按其真实名称识别，普通入口保持原版本。 */
export function resolveReconstructionScene(
  search: string,
  currentSceneName?: string,
): ReconstructionScene {
  const requested = reconstructionScene(new URLSearchParams(search).get('scene'));

  if (requested) return requested;

  const registered = SCENE_CATALOG.find(
    /** 允许 Editor 独立预览每个场景，而不强制跳回普通店。 */
    (scene) => scene.sceneName === currentSceneName,
  );

  if (registered) return registered;

  if (!currentSceneName || currentSceneName === 'MiniMart') return SCENE_CATALOG[0];

  // 未登记的新场景也先使用自己的存档，避免作者复制旧场景试做时覆盖正式普通店。
  const key = encodeURIComponent(currentSceneName);

  return {
    id: `custom:${currentSceneName}`,
    title: currentSceneName,
    sceneName: currentSceneName,
    datasetRoot: 'mm',
    saveKey: `mm-cocos-custom:${key}`,
    qaSaveKey: `mm-cocos-custom-qa:${key}`,
    qaHistoryKey: `mm-cocos-custom-history:${key}`,
  };
}

/** 切换入口保留现有 HTTP 地址与调试参数，存档实际按场景身份独立读取。 */
export function reconstructionSceneUrl(id: string, currentUrl: string): string {
  const scene = reconstructionScene(id);

  if (!scene) throw new Error(`未知还原场景：${id}`);

  const url = new URL(currentUrl);

  url.searchParams.set('scene', scene.id);

  return url.href;
}
