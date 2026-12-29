import js from '@eslint/js'
import globals from 'globals'
import pluginVue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    // public/** 是原样拷贝目录：放图片、_headers 与（将来的）第三方压缩脚本，
    // 不是本项目源码，不参与 lint。若不排除，第三方 js 会带来数百条 error。
    ignores: ['dist/**', 'dist-preview/**', 'dist-ai-e2e/**', 'dist-ai-live/**', 'coverage/**', 'node_modules/**', '.wrangler/**',
      'playwright-report/**', 'test-results/**', 'blob-report/**', 'public/**',
      'evaluation/ai/.local/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  { languageOptions: { globals: { ...globals.browser } } },
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } },
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
    rules: {
      'vue/multi-word-component-names': 'off',
      'vue/singleline-html-element-content-newline': 'off',
    },
  },
  {
    files: ['src/domain/**/*.ts', 'src/content/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['vue', 'vue-router', 'pinia', '@vue/*'], message: '领域层与内容层必须零框架依赖' },
          { group: ['@/stores/*', '@/components/*', '@/views/*', '@/adapters/*', '@/router/*'],
            message: '依赖方向只允许 views → components → features → domain/content' },
        ],
      }],
      'no-restricted-globals': ['error', 'window', 'document', 'localStorage', 'sessionStorage', 'crypto', 'navigator'],
    },
  },
  {
    // 功能层：禁止运行时依赖 stores。参考实现里 features→stores 只有两条 import type，
    // 因此 allowTypeImports 放行类型引用、拦住运行时引用。parser 必须显式给成 TS 解析器，
    // 否则 espree 读不了 `import type`（实测 Parsing error: Unexpected token {）。见 §8.5。
    files: ['src/features/**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    rules: {
      'no-restricted-imports': ['error', {
        paths: [],
        patterns: [
          { group: ['@/stores/*'], message: 'features 运行时禁止依赖 stores（只允许 import type）', allowTypeImports: true },
          { group: ['@/views/*', '@/components/*'], message: '依赖方向只允许 views → components → features' },
        ],
      }],
    },
  },
)
