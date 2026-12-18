import js from '@eslint/js'
import ts from 'typescript-eslint'
import hooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

export default ts.config(js.configs.recommended, ...ts.configs.recommended, {
  files: ['src/**/*.{tsx,ts}'],
  languageOptions: { globals: { ...globals.browser } },
  plugins: { 'react-hooks': hooks },
  rules: { ...hooks.configs.recommended.rules },
})
