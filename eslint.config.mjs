// Leftover checks only: unused variables and code that can never run.
export default [
  { ignores: ["web/js/vendor/**"] },   // other people's code, kept as they wrote it
  {
    files: ["**/*.js", "**/*.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    rules: {
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
      "no-unreachable": "error",
    },
  },
];
