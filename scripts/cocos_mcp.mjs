#!/usr/bin/env node
// 通过本机 Creator MCP 调用工具并展开文本 JSON，供命令行读取编辑器状态与执行操作。
// 用法：node scripts/cocos_mcp.mjs cocos_scene '{"action":"get_info"}'
const [name, argument = '{}'] = process.argv.slice(2);

if (!name) throw new Error('Provide a Cocos MCP tool name and JSON arguments.');

const request =
  name === 'tools/list'
    ? { jsonrpc: '2.0', id: Date.now(), method: name, params: {} }
    : {
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name, arguments: JSON.parse(argument) },
      };

const response = await fetch('http://127.0.0.1:3000/mcp', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(request),
  signal: AbortSignal.timeout(60000),
});

if (!response.ok) throw new Error(`Cocos MCP HTTP ${response.status}`);

const result = await response.json();

for (const item of result.result?.content || []) {
  if (item.type === 'text') {
    try {
      console.log(JSON.stringify(JSON.parse(item.text), null, 2));
    } catch {
      console.log(item.text);
    }
  }
}

if (result.error) throw new Error(JSON.stringify(result.error));

if (name === 'tools/list') console.log(JSON.stringify(result.result, null, 2));
