// Lint rules from the project's code standards: explicit types, no `any`,
// no floating promises, double quotes, 2-space indent, kebab-case file names.
import stylistic from "@stylistic/eslint-plugin";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "tests/fixtures/**", "scripts/**", "eslint.config.mjs"] },
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.json", "./tsconfig.host.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "@stylistic": stylistic },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@stylistic/quotes": ["error", "double", { avoidEscape: true }],
      "@stylistic/indent": ["error", 2, { SwitchCase: 1 }],
      "@stylistic/semi": ["error", "always"],
      "no-restricted-syntax": [
        "error",
        { selector: "NewExpression[callee.name='KeyboardEvent']", message: "Keyboard events could send a message. Never simulate keys." },
        { selector: "CallExpression[callee.property.name='requestSubmit']", message: "Never submit forms in Teams." },
      ],
    },
  },
  {
    files: ["extension/**/*.ts", "host/**/*.ts", "shared/**/*.ts"],
    rules: { "max-lines-per-function": ["error", { max: 40 }] },
  },
  {
    // Tests use loose fixtures and Vitest helpers.
    files: ["tests/**/*.ts"],
    rules: {
      "@typescript-eslint/explicit-module-boundary-types": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/require-await": "off",
    },
  },
);
