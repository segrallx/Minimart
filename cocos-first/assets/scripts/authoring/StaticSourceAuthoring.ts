import { _decorator, Component } from 'cc';

const { ccclass, property, menu } = _decorator;

/** 原生模型持久保存在场景中，在 Creator 内可直接看见和选择。 */

@ccclass('StaticSourceAuthoring')
@menu('MiniMart/原始模型绑定')
export class StaticSourceAuthoring extends Component {
  @property({ displayName: 'APK 资源路径', readonly: true })
  sourcePath = '';

  @property({ displayName: '资源序号', readonly: true })
  sourceIndex = -1;
}
