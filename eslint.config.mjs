import stylistic from '@stylistic/eslint-plugin';
import typescriptParser from '@typescript-eslint/parser';

const declarations = ['const', 'let', 'var'];
const blocks = ['function', 'class', 'block-like', 'if', 'for', 'while', 'do', 'switch', 'try'];
const multilineDeclarations = ['multiline-const', 'multiline-let', 'multiline-var'];

export default [
  {
    ignores: [
      'node_modules/**',
      '.venv/**',
      '.perf-runs/**',
      'cocos-first/library/**',
      'cocos-first/temp/**',
      'cocos-first/build/**',
      'cocos-first/assets/resources/**',
      'cocos-first/assets/editor-models/**',
      'cocos-first/extensions/*',
      '!cocos-first/extensions/minimart-editor-camera/',
      '!cocos-first/extensions/minimart-unlock-editor/',
      '!cocos-first/extensions/minimart-interaction-editor/',
      'fidelity-audit/**',
      'character-export/**',
      'scene-export/**',
      'delivery/**',
      'template/**',
      'tools/**',
    ],
  },
  {
    files: [
      'eslint.config.mjs',
      'cocos-first/assets/scripts/**/*.{ts,js,mjs,cjs}',
      'cocos-first/extensions/minimart-editor-camera/**/*.{js,mjs,cjs}',
      'cocos-first/extensions/minimart-unlock-editor/**/*.{js,mjs,cjs}',
      'cocos-first/extensions/minimart-interaction-editor/**/*.{js,mjs,cjs}',
      'gameplay/**/*.{ts,js,mjs,cjs}',
      'scripts/**/*.{ts,js,mjs,cjs}',
    ],
    languageOptions: {
      parser: typescriptParser,
      ecmaVersion: 'latest',
    },
    plugins: { '@stylistic': stylistic },
    rules: {
      '@stylistic/padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: declarations, next: '*' },
        { blankLine: 'any', prev: declarations, next: declarations },
        { blankLine: 'always', prev: multilineDeclarations, next: '*' },
        { blankLine: 'always', prev: '*', next: multilineDeclarations },
        { blankLine: 'always', prev: blocks, next: '*' },
        { blankLine: 'always', prev: '*', next: blocks },
        { blankLine: 'always', prev: '*', next: 'return' },
        { blankLine: 'always', prev: 'multiline-expression', next: '*' },
        { blankLine: 'always', prev: '*', next: 'multiline-expression' },
        { blankLine: 'always', prev: 'multiline-export', next: '*' },
        { blankLine: 'always', prev: '*', next: 'multiline-export' },
        { blankLine: 'always', prev: 'import', next: '*' },
        { blankLine: 'any', prev: 'import', next: 'import' },
      ],
      '@stylistic/lines-between-class-members': [
        'error',
        {
          enforce: [
            { blankLine: 'always', prev: 'method', next: '*' },
            { blankLine: 'always', prev: '*', next: 'method' },
          ],
        },
      ],
      '@stylistic/no-multiple-empty-lines': ['error', { max: 1, maxBOF: 0, maxEOF: 0 }],
    },
  },
];
