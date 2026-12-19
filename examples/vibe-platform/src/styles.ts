// Build once in the creator's tab. Preview, ZIP and Cloudflare all receive
// the very same static CSS, without shipping a compiler to the app.
import { compile } from "tailwindcss";
import tailwind from "tailwindcss/index.css?raw";

export async function stylesheet(css: string, sources: string[]): Promise<string> {
  const tokensImport = /^\s*@import\s+["']@mcp-b\/design-tokens["'];/;
  if (tokensImport.test(css)) {
    const tokens = await import("@mcp-b/design-tokens/index.css?inline");
    return tokens.default + "\n" + (await stylesheet(css.replace(tokensImport, ""), sources));
  }
  const directive = /^\s*@import\s+["']tailwindcss["'];/;
  if (!directive.test(css)) return css;
  const compiler = await compile(css.replace(directive, () => tailwind));
  // Complete class tokens in strings, including variants and arbitrary values.
  const tokens = new Set<string>();
  for (const source of sources) for (const word of source.split(/[\s"'`]+/)) if (word) tokens.add(word);
  return compiler.build([...tokens]);
}
