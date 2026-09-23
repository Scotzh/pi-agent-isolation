export interface PiUsage {
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
}

export interface ParsedPiStream {
  events: unknown[];
  finalText: string;
  stopReason?: string;
  usage: PiUsage;
  malformedLines: string[];
}

function assistantText(message: unknown): string | undefined {
  if (!message || typeof message !== "object") return undefined;
  const candidate = message as { role?: unknown; content?: unknown };
  if (candidate.role !== "assistant" || !Array.isArray(candidate.content)) return undefined;
  return candidate.content
    .filter((block): block is { type: "text"; text: string } => {
      return Boolean(block && typeof block === "object" && (block as { type?: unknown }).type === "text"
        && typeof (block as { text?: unknown }).text === "string");
    })
    .map((block) => block.text)
    .join("\n");
}

export function parsePiJsonLines(stdout: string): ParsedPiStream {
  const parsed: ParsedPiStream = {
    events: [],
    finalText: "",
    usage: { turns: 0, inputTokens: 0, outputTokens: 0, cost: 0 },
    malformedLines: [],
  };

  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      parsed.malformedLines.push(line);
      continue;
    }
    parsed.events.push(event);

    if (event.type === "message_end") {
      const text = assistantText(event.message);
      if (text !== undefined) {
        parsed.finalText = text;
        parsed.stopReason = event.message?.stopReason ?? event.stopReason;
        parsed.usage.turns += 1;
        const usage = event.message?.usage ?? event.usage;
        parsed.usage.inputTokens += usage?.input ?? 0;
        parsed.usage.outputTokens += usage?.output ?? 0;
        parsed.usage.cost += usage?.cost?.total ?? usage?.cost ?? 0;
      }
    }
  }
  return parsed;
}
