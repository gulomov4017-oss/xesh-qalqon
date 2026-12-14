// ESLint flat config: strict type-aware TypeScript rules plus the project's
// security rules (no dynamic code, no HTML-from-strings sinks).
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const htmlSinks = [
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'createContextualFragment',
  'setHTMLUnsafe',
  'parseHTMLUnsafe',
  'srcdoc',
].map((property) => ({
  property,
  message: 'Untrusted text is rendered with textContent only (see docs/threat-model.md).',
}));

export default defineConfig(
  {
    ignores: ['dist/', 'src/core/generated/', 'playwright-report/', 'test-results/'],
  },
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'off',
      '@typescript-eslint/no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      'no-restricted-properties': [
        'error',
        ...htmlSinks,
        { object: 'document', property: 'write', message: 'Not allowed.' },
        { object: 'document', property: 'writeln', message: 'Not allowed.' },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'eval', message: 'Not allowed.' },
        { name: 'Function', message: 'Not allowed: the Function constructor is eval.' },
      ],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: { console: 'readonly', process: 'readonly', URL: 'readonly' } },
  },
);
