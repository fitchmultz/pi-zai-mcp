import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
  truncateHead,
} from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { isRecord, stringValue } from "./tools.ts";

function unwrapJsonString(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('"')) {
    return text;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return typeof parsed === "string" ? unwrapJsonString(parsed) : text;
  } catch {
    return text;
  }
}

function summarizeResource(resource: Readonly<Record<string, unknown>>): string {
  const label = `[Resource: ${stringValue(resource.uri, "unknown")}]`;
  return typeof resource.text === "string" ? `${label}\n${unwrapJsonString(resource.text)}` : label;
}

function summarizeContentItem(value: unknown): string {
  if (!isRecord(value)) {
    return stringValue(value);
  }
  switch (value.type) {
    case "text":
      if (typeof value.text === "string") {
        return unwrapJsonString(value.text);
      }
      break;
    case "image":
      if (typeof value.mimeType === "string") {
        return `[Image result: ${value.mimeType}, ${typeof value.data === "string" ? value.data.length : 0} base64 chars]`;
      }
      break;
    case "resource":
      if (isRecord(value.resource)) {
        return summarizeResource(value.resource);
      }
      break;
    case "resource_link":
      return `[Resource link: ${stringValue(value.name ?? value.uri, "unknown")}] ${stringValue(value.uri)}`;
    default:
      break;
  }
  return JSON.stringify(value, null, 2);
}

export function summarizeMcpResult(result: unknown): string {
  if (!isRecord(result)) {
    return stringValue(result);
  }
  const parts: string[] = [];
  if (result.isError === true) {
    parts.push("[MCP tool reported an error]");
  }
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      parts.push(summarizeContentItem(item));
    }
  }
  if (result.structuredContent !== undefined) {
    parts.push(`Structured content:\n${JSON.stringify(result.structuredContent, null, 2)}`);
  }
  return parts.length > 0 ? parts.join("\n\n") : JSON.stringify(result, null, 2);
}

async function prepareWindowsSpillDir(profile: string, spillDir: string): Promise<void> {
  const systemRoot = process.env.SystemRoot;
  if (systemRoot === undefined || !isAbsolute(systemRoot)) {
    throw new Error("Cannot locate Windows system tools.");
  }

  // Verify the path top-down before creating anything. A private child ACL alone
  // cannot protect against FILE_DELETE_CHILD on an ancestor.
  const script = String.raw`
    $ErrorActionPreference = 'Stop'
    $profileDir = [IO.Path]::GetFullPath($env:PI_ZAI_SPILL_PROFILE)
    if ([IO.Path]::GetPathRoot($profileDir) -notmatch '^[A-Za-z]:\\$') {
      throw 'The Windows spill profile is not on a local drive.'
    }
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $trusted = @($user, 'S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
    $rights = [Security.AccessControl.FileSystemRights]'Delete, DeleteSubdirectoriesAndFiles, WriteAttributes, WriteExtendedAttributes, ChangePermissions, TakeOwnership'
    $ancestorMask = [int]$rights -bor 0x50000000 # GENERIC_WRITE and GENERIC_ALL
    $profileMask = $ancestorMask -bor [int][Security.AccessControl.FileSystemRights]'WriteData, AppendData'

    function Assert-SafeDirectory([string]$path, [int]$mask) {
      $item = Get-Item -LiteralPath $path -Force
      if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'The Windows spill path contains a reparse point or non-directory.'
      }
      $acl = Get-Acl -LiteralPath $path
      $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
      if ($descriptor.Owner.Value -notin $trusted -or $null -eq $descriptor.DiscretionaryAcl) {
        throw 'The Windows spill directory has an untrusted owner or missing DACL.'
      }
      foreach ($ace in $descriptor.DiscretionaryAcl) {
        if ($ace.AceFlags -band [Security.AccessControl.AceFlags]::InheritOnly) { continue }
        if ($ace.AceType -like 'AccessDenied*') { continue }
        if ($ace.AceType -notlike 'AccessAllowed*' -or
            (($ace.AccessMask -band $mask) -and $ace.SecurityIdentifier.Value -notin $trusted)) {
          throw 'The Windows spill path grants access to an untrusted principal.'
        }
      }
    }

    # Above the profile, create-only rights do not let another user replace an
    # existing directory. Any delete, attribute, or ACL changes are disallowed.
    $ancestors = [Collections.Generic.Stack[string]]::new()
    for ($dir = [IO.Directory]::GetParent($profileDir); $null -ne $dir; $dir = $dir.Parent) {
      $ancestors.Push($dir.FullName)
    }
    foreach ($ancestor in $ancestors) { Assert-SafeDirectory $ancestor $ancestorMask }
    Assert-SafeDirectory $profileDir $profileMask
    $appData = Join-Path $profileDir 'AppData'
    Assert-SafeDirectory $appData $profileMask
    $local = Join-Path $appData 'Local'
    Assert-SafeDirectory $local $profileMask

    # Apply the protected owner-only DACL at creation, not after opening a path
    # under a shared parent. Existing directories must already pass inspection.
    $security = [Security.AccessControl.DirectorySecurity]::new()
    $security.SetSecurityDescriptorSddlForm(("O:{0}D:P(A;OICI;FA;;;{0})" -f $user))
    $app = Join-Path $local 'pi-zai-mcp'
    $root = Join-Path $app 'spills'
    foreach ($path in @($app, $root, $env:PI_ZAI_SPILL_DIR)) {
      [void][IO.Directory]::CreateDirectory($path, $security)
      Assert-SafeDirectory $path -1
    }
  `;
  await new Promise<void>((resolve, reject) => {
    execFile(
      join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      {
        env: { ...process.env, PI_ZAI_SPILL_PROFILE: profile, PI_ZAI_SPILL_DIR: spillDir },
        windowsHide: true,
      },
      (error) => {
        if (error !== null) {
          reject(new Error("Could not verify the Windows spill directory.", { cause: error }));
        } else {
          resolve();
        }
      },
    );
  });
}

export async function truncateForTool(
  text: string,
  {
    platform = process.platform,
    windowsProfileDir = homedir,
    prepareWindowsDir = prepareWindowsSpillDir,
  }: Readonly<{
    platform?: NodeJS.Platform;
    windowsProfileDir?: () => string;
    prepareWindowsDir?: (profile: string, spillDir: string) => Promise<void>;
  }> = {},
): Promise<{ content: string; details: { truncated: boolean; file?: string } }> {
  const truncation = truncateHead(text, {
    maxLines: DEFAULT_MAX_LINES,
    maxBytes: DEFAULT_MAX_BYTES,
  });
  if (!truncation.truncated) {
    return { content: truncation.content, details: { truncated: false } };
  }
  let dir: string;
  if (platform === "win32") {
    try {
      const profile = windowsProfileDir();
      if (!isAbsolute(profile)) {
        throw new Error("Cannot locate the Windows user profile.");
      }
      dir = join(profile, "AppData", "Local", "pi-zai-mcp", "spills", randomUUID());
      await prepareWindowsDir(profile, dir);
    } catch {
      return {
        content:
          truncation.content +
          "\n\n[Z.ai MCP output truncated. Full output was not saved because a private directory could not be secured.]",
        details: { truncated: true },
      };
    }
  } else {
    dir = await mkdtemp(join(tmpdir(), "pi-zai-mcp-"));
    await chmod(dir, 0o700);
  }
  const file = join(dir, "output.txt");
  await writeFile(file, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
  const notice = `\n\n[Z.ai MCP output truncated: ${truncation.outputLines} of ${truncation.totalLines} lines (${formatSize(truncation.outputBytes)} of ${formatSize(truncation.totalBytes)}). Full output saved to: ${file}]`;
  return { content: truncation.content + notice, details: { truncated: true, file } };
}

export async function boundError(error: unknown): Promise<Error> {
  const text = error instanceof Error ? error.message : stringValue(error);
  const bounded = await truncateForTool(text);
  return error instanceof Error && !bounded.details.truncated ? error : new Error(bounded.content);
}
