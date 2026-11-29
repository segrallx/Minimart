'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { UnlockEditorPanel } = require('./renderer.cjs');

module.exports = Editor.Panel.define({
  template: fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8'),
  style: fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8'),
  $: { app: '#app' },
  methods: {
    /** 只读返回面板当前状态，用于验收草稿与实际场景的隔离。 */
    inspect() {
      return this.unlockEditor?.inspect() || null;
    },
  },
  /** 面板就绪后读取当前场景，打开操作本身不写入地贴或保存场景。 */
  ready() {
    this.unlockEditor = new UnlockEditorPanel(this.$.app, Editor);

    this.unlockEditor.load().catch(
      /** 首次加载遇到脚本编译或无关场景时保留手动重新读取入口。 */
      (error) => this.unlockEditor.setNotice(error.message || String(error), 'error'),
    );
  },
  /** 有未应用草稿时允许用户返回编辑，忙碌期间阻止关闭。 */
  beforeClose() {
    return this.unlockEditor?.beforeClose() ?? true;
  },
  /** 关闭只清理面板监听，不影响场景、预览或开发服务。 */
  close() {
    this.unlockEditor?.dispose();
    this.unlockEditor = null;
  },
});
