import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

export interface AgentProfile {
  name: string;
  description: string;
  tools: string[];
  model?: string;
  thinking?: string;
  systemPrompt: string;
  filePath: string;
}

function parseList(value: string | undefined): string[] {
  if (!value) return [];
  const unwrapped = value.trim().replace(/^\[/, "").replace(/\]$/, "");
  return unwrapped.split(",").map((item) => item.trim()).filter(Boolean);
}

export function parseAgentDefinition(source: string, filePath: string): AgentProfile {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) throw new Error(`Agent definition lacks YAML frontmatter: ${filePath}`);

  const metadata = new Map<string, string>();
  for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    metadata.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
  }

  const name = metadata.get("name") ?? "";
  const description = metadata.get("description") ?? "";
  if (!name || !description) throw new Error(`Agent definition requires name and description: ${filePath}`);

  return {
    name,
    description,
    tools: parseList(metadata.get("tools")),
    model: metadata.get("model") || undefined,
    thinking: metadata.get("thinking") || undefined,
    systemPrompt: match[2].trim(),
    filePath,
  };
}

export class AgentRegistry {
  readonly #agents = new Map<string, AgentProfile>();

  static async load(directory: string): Promise<AgentRegistry> {
    const registry = new AgentRegistry();
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const filePath = path.join(directory, entry.name);
      const profile = parseAgentDefinition(await readFile(filePath, "utf8"), filePath);
      if (registry.#agents.has(profile.name)) throw new Error(`Duplicate agent name: ${profile.name}`);
      registry.#agents.set(profile.name, profile);
    }
    return registry;
  }

  get(name: string): AgentProfile {
    const profile = this.#agents.get(name);
    if (!profile) throw new Error(`Unknown agent "${name}". Available: ${this.list().map((a) => a.name).join(", ")}`);
    return profile;
  }

  list(): AgentProfile[] {
    return [...this.#agents.values()];
  }
}
