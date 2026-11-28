import { enforceRule } from "./rule.js";

const plugin = {
  rules: { enforce: enforceRule },
};

export const rules = plugin.rules;
export const configs = {
  recommended: {
    plugins: { "export-visibility": plugin },
    rules: { "export-visibility/enforce": "error" },
  },
};

export default { ...plugin, configs };
export { enforceRule } from "./rule.js";
