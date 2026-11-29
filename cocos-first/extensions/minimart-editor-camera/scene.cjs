'use strict';

// Creator 3.8.6 的 builtin/scene/@types/scene.d.ts 声明了 cce.Camera。
// 以下操作仅作用于 Scene View，不修改保存的场景节点。

/** 读取编辑视口的真实裁剪范围与镜头姿态，供复测留证。 */

function inspectView() {
  return {
    near: cce.Camera.getCameraNear(),
    far: cce.Camera.getCameraFar(),
    view: cce.Camera.getCurCameraInfo(),
  };
}

exports.methods = {
  /** 只更新 Editor Scene View 的深度范围，不修改游戏 Camera 或场景节点。 */

  applyClipping() {
    cce.Camera.setCameraProperty({ near: 1, far: 2000 });

    return inspectView();
  },

  inspectView,

  // 通过 Cocos MCP 的 execute_script 复现视图检查；传入保存姿态可恢复原编辑视角。

  /** 通过保存视图或指定姿态复现不同距离和角度的编辑器检查，并支持原样恢复。 */

  frameView(json) {
    const { Vec3, Quat } = require('cc');
    const options = JSON.parse(json);

    if (options.view) {
      cce.Camera.focus(null, options.view, true);
    } else {
      const position = new Vec3(...options.position);
      const target = new Vec3(...options.target);
      const forward = Vec3.subtract(new Vec3(), position, target);

      forward.normalize();
      const rotation = Quat.fromViewUp(new Quat(), forward, Vec3.UP);
      const view = cce.Camera.getCurCameraInfo();

      view.position = { x: position.x, y: position.y, z: position.z };
      view.rotation = { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w };
      view.viewCenter = { x: target.x, y: target.y, z: target.z };
      cce.Camera.focus(null, view, true);
    }

    cce.Camera.refresh();

    return inspectView();
  },
};
