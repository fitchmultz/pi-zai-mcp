import type { ZaiExtensionAPI as ExtensionAPI } from "../src/register-tool.ts";
import { registerZaiMcpServer } from "../src/index.ts";

export default function zaiMcpZread(pi: ExtensionAPI): void {
  registerZaiMcpServer(pi, "zread");
}
