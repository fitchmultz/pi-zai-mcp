import type { Registry } from "./register-tool.ts";
import type { ZaiPlatform } from "./servers.ts";

type ServiceAuth = Readonly<{ key: string; platform: ZaiPlatform }>;

const ENV_KEYS = [
  ["Z_AI_API_KEY", "ZAI"],
  ["ZAI_API_KEY", "ZAI"],
  ["ZAI_CODING_CN_API_KEY", "ZHIPU"],
] as const;

const BEARER_PREFIX = /^bearer[\t ]+/i;
const BEARER_TOKEN = /^[A-Za-z0-9._~+/-]+=*$/u;

function credentialParts(raw: string) {
  const trimmed = raw.trim();
  const bare = trimmed.replace(BEARER_PREFIX, "");
  return { trimmed, bare, key: bare.trim() };
}

export class CredentialFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialFormatError";
  }
}

function normalizeCredential(raw: string, source: string): string | undefined {
  const { trimmed, bare, key } = credentialParts(raw);
  if (trimmed.length === 0) {
    return undefined;
  }
  if (bare !== key || /^bearer$/i.test(key) || !BEARER_TOKEN.test(key)) {
    throw new CredentialFormatError(
      `Invalid Z.AI API key format in ${source}; check credential for whitespace or control characters.`,
    );
  }
  return key;
}

export function createCredentialRedactor(): Readonly<{
  remember: (raw: string) => void;
  redact: (text: string) => string;
}> {
  const secrets = new Set<string>();
  let pattern: RegExp | undefined;
  const remember = (raw: string) => {
    const { trimmed, key } = credentialParts(raw);
    if (trimmed.length === 0) {
      return;
    }
    for (const value of [raw, trimmed, key]) {
      if (value.length > 0) {
        secrets.add(value);
        // Error bodies and structured results can contain JSON-escaped credentials.
        secrets.add(JSON.stringify(value).slice(1, -1));
      }
    }
    pattern = undefined;
  };
  for (const [name] of ENV_KEYS) {
    const raw = process.env[name];
    if (raw !== undefined) {
      remember(raw);
    }
  }
  return {
    remember,
    redact: (text) => {
      if (secrets.size === 0) {
        return text;
      }
      pattern ??= new RegExp(
        [...secrets]
          .sort((a, b) => b.length - a.length)
          .map((value) => RegExp.escape(value))
          .join("|"),
        "gu",
      );
      return text.replace(pattern, "[redacted]");
    },
  };
}

function platformForUrl(value: string): ZaiPlatform | undefined {
  try {
    const host = new URL(value).hostname.toLowerCase();
    if (host === "z.ai" || host.endsWith(".z.ai")) {
      return "ZAI";
    }
    if (host === "bigmodel.cn" || host.endsWith(".bigmodel.cn")) {
      return "ZHIPU";
    }
  } catch (error) {
    if (error instanceof TypeError) {
      return undefined;
    }
    throw error;
  }
  return undefined;
}

function zaiProviderCandidates(registry: Registry): ReadonlyMap<string, ZaiPlatform> {
  const candidates = new Map<string, ZaiPlatform>([
    ["zai", "ZAI"],
    ["zai-coding-cn", "ZHIPU"],
  ]);
  for (const model of registry.getAll()) {
    const platform = platformForUrl(model.baseUrl);
    if (platform !== undefined && !candidates.has(model.provider)) {
      candidates.set(model.provider, platform);
    }
  }
  return candidates;
}

export function hasApiKeySource(registry: Registry): boolean {
  return (
    ENV_KEYS.some(([name]) => (process.env[name]?.trim().length ?? 0) > 0) ||
    [...zaiProviderCandidates(registry).keys()].some(
      (id) => registry.getProviderAuthStatus(id).configured,
    )
  );
}

async function providerApiKey(registry: Registry, id: string): Promise<string | undefined> {
  try {
    return (await registry.getProviderAuth(id))?.auth.apiKey;
  } catch {
    // The resolver may fail before we know the credential it would have returned.
    throw new Error("Failed to resolve the Z.AI API key from Pi provider authentication.");
  }
}

export async function getServiceAuth(
  registry: Registry,
  remember?: (raw: string) => void,
  signal?: AbortSignal,
): Promise<ServiceAuth | undefined> {
  for (const [name, platform] of ENV_KEYS) {
    const raw = process.env[name];
    const key = raw === undefined ? undefined : normalizeCredential(raw, name);
    if (key !== undefined) {
      return { key, platform };
    }
  }
  // Native auth owns templates, commands and refresh; the first key wins.
  for (const [id, platform] of zaiProviderCandidates(registry)) {
    signal?.throwIfAborted();
    const raw = await providerApiKey(registry, id);
    if (raw === undefined) {
      continue;
    }
    remember?.(raw);
    const key = normalizeCredential(raw, "Pi provider authentication");
    if (key !== undefined) {
      return { key, platform };
    }
  }
  return undefined;
}
