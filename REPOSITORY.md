# 仓库内容与本地文件

维护源码位于本仓库的 `cocos-first/`、`scripts/`、`character-tools/` 和 `gameplay/`。`gameplay/Game.ts` 是指向同仓库模拟源码的相对软链接，不维护第二份实现。

Creator 工程的 `assets/` 及全部配套 `.meta`、共享项目设置、原生编辑模型、运行资源和动画数据均随仓库保存。克隆后可用 Cocos Creator 3.8.6 打开 `cocos-first/`，构建和浏览器运行无需原始 APK 或拆包目录。操作见根目录 README 与 `cocos-first/EDITOR_GUIDE.md`。

测试使用的关卡配置、原参数证据、UI 原图和字体也保留。`fidelity-audit/` 中保存审计结论及精选证据帧；大量逐帧视频探针、旧存档和中间节点转储留在本地。
其中一次性拆包探针 Python 脚本也留在本地，不作为维护源码分发；正式工具统一位于 `scripts/` 和 `character-tools/`。原始反汇编文本保留取证时的空白形式。

以下内容不入库：Creator 缓存与构建输出、Python 环境、`node_modules`、日志、原始 APK/RAR/录像、重复模板、下载的拆包工具，以及链接到个人外部工作目录的 `work`、`packages`、`output`。

`cocos-first/extensions/` 中的 Cocos MCP 是本机可选安装，不随源码分发。需要 Editor MCP 功能时自行安装和配置；游戏与标准 Creator 构建不依赖该扩展。扩展的许可证、sidecar、依赖和机器配置均保持本地。

`character-tools/` 和部分导出脚本用于追溯原资源，重新拆包时需要另行提供原始资源及对应 Python/Blender 环境。已导入的运行资源和原生模型可以直接编辑，不需要先运行这些脚本。

HTML ZIP 由 `scripts/package_web.py` 生成，留在本地 `delivery/`；仓库保留验证记录 JSON。局域网预览的 IP 由启动脚本现场读取，不把本机 IP 当作固定部署地址。
