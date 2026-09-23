import path from "node:path";
import { fileURLToPath } from "node:url";

const WINDOWS_ROOT = /^[A-Za-z]:[\\/]/;

export function isPathInside(root: string, candidate: string): boolean {
  const resolvedRoot = path.resolve(root);
  let resolvedCandidate: string;
  try {
    if (/^file:/i.test(candidate)) {
      resolvedCandidate = path.resolve(fileURLToPath(candidate));
    } else if (/^[A-Za-z][A-Za-z0-9+.-]*:/i.test(candidate) && !WINDOWS_ROOT.test(candidate)) {
      // File-oriented tools must not use another URI scheme to bypass local
      // path containment. Network access belongs in a separately scoped tool.
      return false;
    } else {
      resolvedCandidate = path.resolve(root, candidate);
    }
  } catch {
    return false;
  }
  const relative = path.relative(resolvedRoot, resolvedCandidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function pathFromToolInput(input: Record<string, unknown>): string | undefined {
  const value = input.path ?? input.file_path;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function looksAbsolute(candidate: string): boolean {
  return path.isAbsolute(candidate) || WINDOWS_ROOT.test(candidate);
}

const BASE_ENV_KEYS = [
  "PATH",
  "Path",
  "PATHEXT",
  "SystemRoot",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "HOME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "TERM",
];

const PROVIDER_ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_OAUTH_TOKEN",
  "OPENAI_API_KEY",
  "AZURE_OPENAI_API_KEY",
  "AZURE_OPENAI_BASE_URL",
  "AZURE_OPENAI_RESOURCE_NAME",
  "AZURE_OPENAI_API_VERSION",
  "AZURE_OPENAI_DEPLOYMENT_NAME_MAP",
  "GOOGLE_API_KEY",
  "GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "DEEPSEEK_API_KEY",
  "NVIDIA_API_KEY",
  "GROQ_API_KEY",
  "CEREBRAS_API_KEY",
  "XAI_API_KEY",
  "FIREWORKS_API_KEY",
  "TOGETHER_API_KEY",
  "BASETEN_API_KEY",
  "AI_GATEWAY_API_KEY",
  "ZAI_API_KEY",
  "KIMI_API_KEY",
  "MISTRAL_API_KEY",
  "MINIMAX_API_KEY",
  "MINIMAX_CN_API_KEY",
  "MOONSHOT_API_KEY",
  "OPENCODE_API_KEY",
  "META_API_KEY",
  "CLOUDFLARE_API_KEY",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_GATEWAY_ID",
  "QWEN_TOKEN_PLAN_API_KEY",
  "QWEN_TOKEN_PLAN_CN_API_KEY",
  "ZAI_CODING_CN_API_KEY",
  "XIAOMI_API_KEY",
  "XIAOMI_TOKEN_PLAN_CN_API_KEY",
  "XIAOMI_TOKEN_PLAN_AMS_API_KEY",
  "XIAOMI_TOKEN_PLAN_SGP_API_KEY",
  "AWS_PROFILE",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_BEARER_TOKEN_BEDROCK",
  "AWS_REGION",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
];

export function buildIsolatedEnv(
  source: NodeJS.ProcessEnv,
  taskRoot: string,
  extraKeys: string[] = [],
): NodeJS.ProcessEnv {
  const output: NodeJS.ProcessEnv = { PI_TASK_ROOT: path.resolve(taskRoot) };
  const allowed = new Set([...BASE_ENV_KEYS, ...PROVIDER_ENV_KEYS, ...extraKeys]);
  for (const key of allowed) {
    if (source[key] !== undefined) output[key] = source[key];
  }
  return output;
}
