import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const roots = [
  'cocos-first/assets/scripts',
  'cocos-first/extensions/minimart-editor-camera',
  'cocos-first/extensions/minimart-unlock-editor',
  'cocos-first/extensions/minimart-interaction-editor',
  'gameplay',
  'scripts',
  'character-tools',
];

const selected = process.argv.slice(2);
const sourceFiles = [];
const issues = [];
let functions = 0;
const chinese = /[\u3400-\u9fff]/;

const directives = new RegExp(
  '@ts-(?:nocheck|check|ignore|expect-error)|eslint|prettier-ignore|' +
    'sourceMappingURL|<reference\\s|SPDX-License-Identifier',
);

/** 收集维护范围内的源码，跳过软链接、缓存和第三方依赖。 */
function collect(directory) {
  if (!fs.existsSync(directory)) return;

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);

    if (entry.isSymbolicLink()) continue;

    if (entry.isDirectory()) {
      if (!['node_modules', '__pycache__'].includes(entry.name)) collect(filename);
    } else if (/\.(?:ts|js|mjs|cjs|py)$/.test(filename)) sourceFiles.push(filename);
  }
}

/** 读取节点紧邻的前导注释，让具名函数和内联回调使用同一覆盖规则。 */
function leading(node, source) {
  // TypeScript 的前导范围接口忽略等号后同一行的注释；此区间只有节点前的空白与注释。
  const trivia = source.text.slice(node.getFullStart(), node.getStart(source));

  return trivia.match(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g) || [];
}

/** 统计语句中直接定义的函数，避免用一段通用说明覆盖多个不同回调。 */
function directFunctions(node) {
  let count = 0;

  /** 遇到函数即停止深入，其内部函数应由自己的局部语句解释。 */
  function visit(child) {
    if (ts.isFunctionLike(child) && child.body) {
      count += 1;

      return;
    }

    ts.forEachChild(child, visit);
  }

  visit(node);

  return count;
}

/** 接受函数自身、所属变量或单回调语句的中文说明，保持自然的源码排版。 */
function documented(node, source) {
  const candidates = [...leading(node, source)];

  if (node.body) candidates.push(...leading(node.body, source));

  let parent = node.parent;

  while (parent && !ts.isBlock(parent) && !ts.isSourceFile(parent)) {
    if (ts.isClassLike(parent) || (ts.isFunctionLike(parent) && parent !== node)) break;

    if (
      ts.isVariableDeclaration(parent) ||
      ts.isVariableStatement(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isPropertyAssignment(parent)
    ) {
      candidates.push(...leading(parent, source));
    }

    if (ts.isStatement(parent)) {
      if (directFunctions(parent) === 1) candidates.push(...leading(parent, source));

      break;
    }

    parent = parent.parent;
  }

  return candidates.some(
    /** 必须存在实际中文说明，单独的工具指令不能代替函数文档。 */
    (comment) => chinese.test(comment),
  );
}

/** 检查函数说明与人工注释语言，不执行任何待检查源码。 */
function inspect(filename) {
  const source = ts.createSourceFile(
    filename,
    fs.readFileSync(filename, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );

  const ranges = new Map();

  /** 收集全部节点的注释，并对每个带实现的函数逐一检查。 */
  function visit(node) {
    const comments = [
      ...(ts.getLeadingCommentRanges(source.text, node.getFullStart()) || []),
      ...(ts.getTrailingCommentRanges(source.text, node.end) || []),
    ];

    for (const range of comments) ranges.set(range.pos, range);

    if (ts.isFunctionLike(node) && node.body) {
      functions += 1;

      if (!documented(node, source)) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

        issues.push(`${path.relative(root, filename)}:${line}: 函数缺少中文意图与作用说明`);
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(source);

  for (const range of ranges.values()) {
    const text = source.text.slice(range.pos, range.end);

    if (chinese.test(text) || directives.test(text) || !/[a-zA-Z]/.test(text)) continue;

    const line = source.getLineAndCharacterOfPosition(range.pos).line + 1;

    issues.push(`${path.relative(root, filename)}:${line}: 人工注释应使用中文`);
  }
}

for (const directory of roots) collect(path.join(root, directory));

const files = sourceFiles.filter(
  /** 可传相对路径缩小检查范围，方便并行维护不同模块。 */
  (filename) =>
    !selected.length ||
    selected.some(
      /** 路径前缀同时支持单个文件和整个模块目录。 */
      (prefix) => path.relative(root, filename).startsWith(prefix.replace(/\/$/, '')),
    ),
);

for (const filename of files) if (!filename.endsWith('.py')) inspect(filename);

const python = fs.existsSync(path.join(root, '.venv/bin/python3'))
  ? path.join(root, '.venv/bin/python3')
  : 'python3';

const pythonFiles = files.filter(
  /** Python 使用标准库 AST 单独检查文档字符串和 lambda 说明。 */
  (filename) => filename.endsWith('.py'),
);

if (pythonFiles.length) {
  const result = JSON.parse(
    execFileSync(
      python,
      [path.join(root, 'scripts/check_python_comments.py'), root, ...pythonFiles],
      { encoding: 'utf8' },
    ),
  );

  functions += result.functions;
  issues.push(...result.issues);
}

if (issues.length) {
  console.error(issues.join('\n'));
  console.error(`中文函数注释检查未通过：${issues.length} 处。`);
  process.exitCode = 1;
} else console.log(`中文注释检查通过：${files.length} 个源码文件，${functions} 个函数或回调。`);
