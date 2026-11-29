'use strict';

// Scene View 使用独立的透视相机。默认近远裁剪 0.01/10000 无法稳定区分间隔仅
// 0.04–0.05 单位的原模型表面；这里只保存本工程两个参数，不复制个人视角或全局设置。
const CLIP = Object.freeze({ near: 1, far: 2000 });

/** 只写入本工程 Scene View 的近远裁剪值，保留全局偏好和个人镜头布局。 */

async function writePreferences() {
  await Editor.Profile.setConfig('scene', 'camera.near', CLIP.near, 'local');
  await Editor.Profile.setConfig('scene', 'camera.far', CLIP.far, 'local');
}

/** 显式应用项目裁剪设置，并在当前场景已就绪时同步更新视口相机。 */

async function apply() {
  await writePreferences();
  let currentView = null;

  try {
    currentView = await Editor.Message.request('scene', 'execute-scene-script', {
      name: 'minimart-editor-camera',
      method: 'applyClipping',
      args: [],
    });
  } catch {
    // 初次打开工程时场景进程可能尚未建立；稍后初始化的视口会读取上述项目配置。
  }

  return { ...(await status()), currentView };
}

/** 读回实际的项目局部配置，供调试和加载核验。 */

async function status() {
  return {
    scope: 'project-local Scene View',
    near: await Editor.Profile.getConfig('scene', 'camera.near', 'local'),
    far: await Editor.Profile.getConfig('scene', 'camera.far', 'local'),
  };
}

exports.methods = { apply, status };
// 场景脚本在扩展加载回调之后注册，此处只写配置，避免向尚未注册的场景脚本发送消息。
exports.load = writePreferences;

exports.unload =
  /** 卸载时保留项目已确认的配置；此扩展不注册常驻监听器。 */
  function unload() {};
