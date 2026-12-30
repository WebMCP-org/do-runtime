import { transformSync } from "@babel/core";
import decorators from "@babel/plugin-proposal-decorators";

// Match agents/vite's TC39 transform. The browser can't resolve Babel
// plugins by package name, so import the plugin and use the workspace root.
export function lowerDecorators(code: string) {
  return transformSync(code, {
    cwd: "/",
    plugins: [[decorators, { version: "2023-11" }]],
  })?.code;
}
