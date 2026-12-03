const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

let allocations = 0;
let writes = 0;

class Element {
  /** 建立能统计创建和样式写入的最小节点，验证圆气泡在连续帧中保持复用。 */
  constructor(tag) {
    allocations++;
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.hidden = false;

    this.style = new Proxy(
      { cssText: '' },
      {
        /** 记录包括同值覆盖在内的全部样式赋值，暴露气泡每帧重复写入问题。 */
        set(target, key, value) {
          writes++;
          target[key] = value;

          return true;
        },
      },
    );
  }

  /** 保留节点顺序，模拟图标、数量、尾点和耐心条的原始层级。 */
  appendChild(child) {
    this.children.push(child);

    return child;
  }

  /** 在原内容前插入背景图片，验证图标和文本引用不会被替换。 */
  insertBefore(child, before) {
    this.children.splice(this.children.indexOf(before), 0, child);

    return child;
  }

  /** 空src会触发错误图片请求，测试在赋值边界直接拒绝此回归。 */
  set src(value) {
    assert(value, '气泡图片不得写入空src');
    this._src = value;
  }

  /** 返回图片当前地址，用于核对有图和缺图分支。 */
  get src() {
    return this._src;
  }

  /** 删除src属性保持图片未请求状态，不把空值当作新的URL。 */
  removeAttribute(name) {
    if (name === 'src') delete this._src;
  }
}

const source = fs.readFileSync(
  path.join(__dirname, '../cocos-first/assets/scripts/runtime/CustomerBubblePresentation.ts'),
  'utf8',
);

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES5,
    module: ts.ModuleKind.CommonJS,
    downlevelIteration: false,
  },
  reportDiagnostics: true,
});

assert.equal(compiled.diagnostics.length, 0);
const exported = {};

vm.runInNewContext(compiled.outputText, {
  exports: exported,
  document: {
    /** 只允许通过真实呈现 helper 创建必要背景和第二颗尾点。 */
    createElement(tag) {
      return new Element(tag);
    },
  },
});

const resources = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../cocos-first/assets/resources/mm/ui-icons.json')),
);

const circle = fs.readFileSync(
  path.join(__dirname, '../character-export/ui-icons/customer-circle.png'),
);

assert.equal(resources['customer-circle'], 'data:image/png;base64,' + circle.toString('base64'));
const el = new Element('div');
const line = new Element('div');
const icon = new Element('img');
const text = { nodeValue: '0/3' };
const tail = new Element('span');
const bar = new Element('span');

line.appendChild(icon);
line.appendChild(text);
el.appendChild(line);
el.appendChild(tail);
el.appendChild(bar);
const entry = { el, icon, text, tail, bar };

exported.createCustomerBubble(entry, resources['customer-circle']);
assert.equal(el.children[0].src, resources['customer-circle']);
assert.equal(el.children[0].hidden, false);
assert.equal(el.children[1], line);
assert.equal(entry.icon, icon);
assert.equal(entry.text, text);
assert.equal(entry.bubbleLine, line);
assert(line.style.cssText.includes('flex-direction:column'));
assert.equal(tail.children.length, 1, 'original tail plus one smaller dot yields two thought dots');

const afterCreate = allocations;

writes = 0;

for (let frame = 0; frame < 600; frame++) {
  exported.createCustomerBubble(entry, resources['customer-circle']);
  exported.syncCustomerBubble(entry, false);
}

assert.equal(allocations, afterCreate);
assert.equal(writes, 0, 'unchanged shopping frames must neither allocate nor rewrite styles');
exported.syncCustomerBubble(entry, true);
assert.equal(entry.el.style.width, '48px');
assert.equal(entry.icon.style.width, '34px');
assert.equal(entry.text.nodeValue, '0/3', 'helper never changes demand state or displayed value');

writes = 0;

for (let frame = 0; frame < 600; frame++) exported.syncCustomerBubble(entry, true);

assert.equal(writes, 0);
assert.equal(allocations, afterCreate);
const missingEl = new Element('div');
const missingLine = new Element('div');

missingEl.appendChild(missingLine);

exported.createCustomerBubble(
  { el: missingEl, icon: new Element('img'), text: { nodeValue: '0/1' } },
  '',
);

assert.equal(missingEl.children[0].src, undefined, '缺少背景资源时不生成当前HTML图片请求');
assert.equal(missingEl.children[0].hidden, true);
console.log('PASS original-circle Sprite, vertical content, two thought dots, 1200 stable frames');
