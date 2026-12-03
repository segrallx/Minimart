// 仅解析内嵌归档并校验字节范围，不执行广告 HTML 中的脚本。
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const [source, destination] = process.argv.slice(2);

if (!source || !destination)
  throw new Error('用法：node scripts/extract_rok_pa_archive.mjs 源HTML 解包目录');

const original = await fs.readFile(source);
const html = original.toString('utf8');
const marker = 'window.__adapter_archive__=';
const offset = html.indexOf(marker);

if (offset < 0) throw new Error('未找到支持的 Cocos 内嵌归档');

// 归档头是 JSON 对象，逐字符识别边界，避免用 eval 执行来源脚本。
let depth = 0;
let quoted = false;
let escaped = false;
let end = offset + marker.length;

for (; end < html.length; end++) {
  const char = html[end];

  if (quoted) {
    if (escaped) escaped = false;
    else if (char === '\\') escaped = true;
    else if (char === '"') quoted = false;
  } else if (char === '"') quoted = true;
  else if (char === '{') depth++;
  else if (char === '}' && --depth === 0) break;
}

const manifest = JSON.parse(html.slice(offset + marker.length, end + 1));
const compression = html.match(/window\.__adapter_archive_compression__="([^"]+)"/)?.[1];
const encoded = html.match(/window\.__zip__="([^"]+)"/)?.[1];

if (compression !== 'brotli' || !encoded) throw new Error('本工具仅接受已核验的 Brotli 内嵌包');

const data = zlib.brotliDecompressSync(Buffer.from(encoded, 'base64'));

if (data.length !== manifest.u) throw new Error('归档展开总长度不一致');

const root = path.resolve(destination);
const files = [];

for (const [name, entry] of Object.entries(manifest.files)) {
  const filename = path.resolve(root, name);

  if (!filename.startsWith(root + path.sep)) throw new Error(`非法归档路径：${name}`);

  if (
    !Number.isSafeInteger(entry.o) ||
    !Number.isSafeInteger(entry.l) ||
    entry.o < 0 ||
    entry.l < 0 ||
    entry.o + entry.l > data.length
  )
    throw new Error(`非法归档字节范围：${name}`);

  const bytes = data.subarray(entry.o, entry.o + entry.l);

  await fs.mkdir(path.dirname(filename), { recursive: true });
  await fs.writeFile(filename, bytes);
  files.push({ path: name, bytes: bytes.length, sha256: digest(bytes), mime: entry.m });
}

const record = {
  sourceFilename: path.basename(source),
  sourceSha256: digest(original),
  sourceBytes: original.length,
  compression,
  unpackedBytes: data.length,
  fileCount: files.length,
  files,
};

await fs.writeFile(
  path.join(root, 'extraction-manifest.json'),
  JSON.stringify(record, null, 2) + '\n',
);

console.log(
  JSON.stringify({ files: files.length, bytes: data.length, sourceSha256: digest(original) }),
);

/** 记录原始字节哈希，后续可核对同一素材与每个提取文件的来源。 */
function digest(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}
