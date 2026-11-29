# 源码开发约定

- 所有人工编写的代码注释必须使用中文；API、类名和必要的技术标识保留原名，编译器指令保持有效语法。
- 每个函数、类方法、构造函数和回调都应有中文说明，讲清意图、作用与影响行为的关键约束，避免只复述函数名。
- 新增或修改函数时同步维护注释；提交前检查注释覆盖，禁止把这项约定只作为本轮临时要求。
- 维护唯一源码，不复制 `gameplay/Game.ts` 指向的模拟实现。
- 函数、类方法、主要控制流和独立逻辑块之间留一行；连续短声明、类字段和 import 可保持成组，不给每条语句加空行。
- 留白由 ESLint Stylistic 自动修复和检查，Prettier 负责其余排版；`format`、`format:check`、`verify` 均包含留白规则。
- 修改 TypeScript、JavaScript、CSS 或项目配置后，运行 `npm run format`，保持真实的多行源码。
- 修改 Python 后运行 `npm run format:python`；Ruff 只做排版，不执行 lint 自动修复。
- 提交前运行 `npm run verify`，统一检查排版、物理行宽、中文函数注释、类型及回归测试；单独检查注释使用 `npm run check:comments`。
- 不以新增 `tsnocheck` 或关闭项目检查来消除类型错误；修正类型声明或兼容的类型库配置。
- 长 HTML/CSS 与素材字符串拆成短段并拼接，保持运行值不变，不留下压缩式长行。
- 不用代码格式化器重写 Creator 的场景、预制体、导入资源或 `.meta`；在 Editor 中修改并保存。
- Creator 缓存、构建包、日志、原始 APK/视频和本机 MCP 扩展保持在 `.gitignore` 范围内。
