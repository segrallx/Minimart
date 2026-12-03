const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const scripts = path.resolve(__dirname, '../../cocos-first/assets/scripts');
const modules = new Map();

/** 转译真实元数据及其任务、镜头模块，兼容 Node 的参数属性语法限制而不替换业务表。 */
function load(filename) {
  const absolute = path.resolve(filename);

  if (modules.has(absolute)) return modules.get(absolute).exports;

  const source = fs.readFileSync(absolute, 'utf8');

  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  });

  const module = { exports: {} };

  modules.set(absolute, module);

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    require: /** 仅加载源码目录中的相对模块，不引入编辑器或伪造运行时常量。 */ (specifier) => {
      const dependency = path.resolve(path.dirname(absolute), specifier);

      if (!dependency.startsWith(scripts + path.sep))
        throw new Error('Unexpected metadata dependency');

      return load(dependency.endsWith('.ts') ? dependency : dependency + '.ts');
    },
  });

  return module.exports;
}

module.exports = {
  ...load(path.join(scripts, 'authoring/UnlockEditorMetadata.ts')),
  ...load(path.join(scripts, 'runtime/ProgressionPlan.ts')),
  ...load(path.join(scripts, 'BalanceRules.ts')),
  ...load(path.join(scripts, 'runtime/PadFocusRules.ts')),
};
