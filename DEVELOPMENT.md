# 开发与排版

使用 Node.js 22.13 及以上的 22.x，或 Node.js 24 及更新版本（本机已验证 22.22.0），在仓库根目录执行 `npm ci`。项目固定使用 Prettier 3.10.1，
避免不同电脑使用不同格式规则。TypeScript 5.9.3 仅用于 VS Code 和静态检查，Creator
仍使用其自带的编译流程。

本机已安装 Prettier、ESLint 与 Ruff 的 VS Code 扩展。

在 VS Code 中打开仓库根目录或单独打开 `cocos-first/` 都可以。安装工作区推荐的
`Prettier - Code formatter` 扩展后，保存或粘贴代码会自动格式化；保存时 ESLint 同时补齐逻辑块之间的空行。两种打开方式都已配置
默认格式化器、100 列参考线和工作区 TypeScript SDK。如果 VS Code 询问使用哪个
TypeScript 版本，选择“使用工作区版本”。

常用命令在仓库根目录执行：

```sh
npm run format
npm run format:check
npm run format:python
npm run format:python:check
npm run check:comments
npm run typecheck
npm test
npm run verify
```

单独打开 Creator 工程时也可执行同名命令，它们会转到仓库根目录的配置。
每个函数、类方法、构造函数和回调都必须使用中文说明意图与作用；需要时说明时序、坐标或状态约束。
其他人工注释也使用中文，编译器指令和 API 标识保留有效原名。该约定永久保存在根目录
`AGENTS.md`，后续修改同样遵守。`check:comments` 使用 TypeScript/Python AST 检查函数覆盖和
人工注释语言，允许紧邻回调的说明；它不替代人工复核注释是否准确。`verify` 汇总全部检查。
`eslint.config.mjs` 使用 ESLint 10.16.0、Stylistic 6.0.1 和 TypeScript parser 8.74.0。
函数、类方法、主要控制流和多行逻辑块之间保留一行；连续短声明、类字段与 import
可以成组排列，不会给每条语句加空行。`format` 先修复留白，再运行 Prettier；
`format:check` 与 `verify` 同时检查两种规则。仅操作留白可用 `format:spacing` 与
`format:spacing:check`。VS Code 的 `source.fixAll.eslint` 设置覆盖手动保存及失焦自动保存，
根目录与单开 Creator 工程都使用仓库根目录的规则。

`format:check` 也检查全部自有源码的物理行宽，上限 110 列；Prettier 的目标宽度是 100 列。
格式采用两个空格缩进、分号、单引号、LF 换行和 100 列目标宽度。多个语句必须分行，
长对象、调用参数和条件表达式由工具拆成多行。较长 HTML/CSS 字符串使用分段数组
`join('')`，使物理源码行可读，同时保留原始字符串内容。原图与字体的 Base64 数据
也按短段保存，测试会核对拼接后的原始字节。

导入的 `assets/resources/`、原生模型、`.meta`、`.scene` 和构建缓存由 Creator 管理，
不交给代码格式化器重写。其他需要排除的文件在 `.prettierignore` 中列明。

`cocos-first/tsconfig.json` 使用 ES2020 与 DOM 类型库，支持源码中的 `Object.values`、
`Map`、`Set` 和浏览器 API；允许只检查、不输出的 `.ts` 扩展名导入。Creator 第一次
打开项目后会生成 `temp/` 下的引擎声明，随后 `npm run typecheck` 可检查项目源码。

Python 源码采用 Ruff 0.14.8，保存时也会自动排版；规则位于 `pyproject.toml`。
新电脑先创建 `.venv`，再运行 `.venv/bin/python3 -m pip install -r requirements-dev.txt`
（使用 uv 时可运行 `uv pip install --python .venv/bin/python3 -r requirements-dev.txt`）。
`format:python` 只调整 `scripts/` 与 `character-tools/`，不执行 lint 自动修复。
