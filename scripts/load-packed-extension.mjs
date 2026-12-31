import assert from "node:assert/strict";
import { join } from "node:path";
import { DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";

// Run inside the temporary npm project so Pi and its peers resolve as a consumer sees them.
const cwd = process.cwd();
const loader = new DefaultResourceLoader({
  cwd,
  agentDir: join(cwd, "agent"),
  settingsManager: SettingsManager.inMemory(),
  noExtensions: true,
  noSkills: true,
  noPromptTemplates: true,
  noThemes: true,
  noContextFiles: true,
  additionalExtensionPaths: [join(cwd, "node_modules", "pi-zai-mcp")],
});
await loader.reload();
const { errors, extensions } = loader.getExtensions();
assert.deepEqual(
  {
    errors,
    tools: extensions
      .values()
      .flatMap((extension) => extension.tools.keys())
      .toArray()
      .sort(),
    commands: extensions
      .values()
      .flatMap((extension) => extension.commands.keys())
      .toArray(),
  },
  {
    errors: [],
    tools: ["z_ai_reader", "z_ai_search", "z_ai_vision", "z_ai_zread"],
    commands: ["zai-mcp-status"],
  },
);
