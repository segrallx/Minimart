import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const sourceRoots = [
  'cocos-first/assets/scripts',
  'cocos-first/extensions/minimart-editor-camera',
  'cocos-first/extensions/minimart-unlock-editor',
  'cocos-first/extensions/minimart-interaction-editor',
  'gameplay',
  'scripts',
  'character-tools',
];

const extensions = new Set(['.ts', '.js', '.mjs', '.cjs', '.py', '.css']);
const limit = 110;
let files = 0;
let violations = 0;

/** 递归检查维护中的源码，跳过软链接和 Python 缓存，避免重复扫描唯一实现。 */
function inspect(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);

    if (entry.isSymbolicLink()) continue;

    if (entry.isDirectory()) {
      if (entry.name !== '__pycache__') inspect(filename);

      continue;
    }

    if (!entry.isFile() || !extensions.has(path.extname(filename))) continue;

    files += 1;
    const lines = fs.readFileSync(filename, 'utf8').split(/\r?\n/);

    // 按 Unicode 字符数检查每一行，并输出相对仓库路径以便编辑器定位超长源码。
    lines.forEach((line, index) => {
      const length = [...line].length;

      if (length <= limit) return;

      violations += 1;
      const relative = path.relative(root, filename);

      console.error(`${relative}:${index + 1}: ${length} columns (maximum ${limit})`);
    });
  }
}

// 对游戏源码和资源工具应用同一行宽规范，路径始终相对当前仓库解析。
sourceRoots.forEach((directory) => inspect(path.join(root, directory)));

if (violations > 0) {
  console.error('Split long comments or string values into readable lines.');
  process.exitCode = 1;
} else {
  console.log(`${files} source files checked; all physical lines are <= ${limit} columns.`);
}
