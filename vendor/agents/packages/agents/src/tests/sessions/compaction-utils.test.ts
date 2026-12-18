import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { createCompactFunction, type SessionMessage } from "../../sessions";
import { buildSummaryPrompt } from "../../sessions/compaction-helpers";
import {
  COMPACTION_PREFIX,
  OLDEST_PART,
  isCompactionMessage
} from "../../sessions/compaction-helpers";

function textMessage(id: string, text: string, role = "user"): SessionMessage {
  return { id, role, parts: [{ type: "text", text }] };
}

/** A conversation long enough to have a compressible middle. */
function conversation(count: number): SessionMessage[] {
  return Array.from({ length: count }, (_, index) =>
    textMessage(
      `m${index}`,
      `turn ${index} ${"body ".repeat(20)}`,
      index % 2 === 0 ? "user" : "assistant"
    )
  );
}

describe("createCompactFunction", () => {
  it("returns null for a conversation with no compressible middle", async () => {
    const compact = createCompactFunction({
      summarize: async () => {
        throw new Error("must not summarize");
      }
    });
    expect(await compact(conversation(5))).toBeNull();
  });

  it("compacts an oversized turn while protecting the opening and newest message", async () => {
    const compact = createCompactFunction({
      summarize: async () => "the summary",
      protectHead: 1,
      minTailMessages: 1
    });
    const messages = [
      textMessage("first", "request"),
      textMessage("middle", "x".repeat(120_000), "assistant"),
      textMessage("last", "y".repeat(120_000), "assistant")
    ];
    expect(await compact(messages)).toEqual({
      fromMessageId: "middle",
      toMessageId: "middle",
      summary: "the summary"
    });

    // A paged round left the newest message outside this batch. It still
    // satisfies the tail minimum, so the range must be identical.
    const oldest = Object.assign(messages.slice(0, 2), {
      [OLDEST_PART]: { messages: 1, tokens: 30_000 }
    });
    expect(await compact(oldest)).toEqual(await compact(messages));
  });

  it("rejects invalid protected message counts before cutting a range", () => {
    const summarize = async () => "summary";
    expect(() => createCompactFunction({ summarize, protectHead: -1 })).toThrow(
      RangeError
    );
    expect(() =>
      createCompactFunction({ summarize, minTailMessages: 1.5 })
    ).toThrow(RangeError);
  });

  it("summarizes the middle and protects the head and tail", async () => {
    let prompt = "";
    const compact = createCompactFunction({
      summarize: async (received) => {
        prompt = received;
        return "the summary";
      },
      keepRecentTokens: 1
    });
    const messages = conversation(12);

    const result = await compact(messages);
    expect(result).not.toBeNull();
    // The first three messages stay verbatim, so the range starts at m3.
    expect(result?.fromMessageId).toBe("m3");
    expect(result?.summary).toBe("the summary");
    // At least the last two messages are protected from the range.
    expect(result?.toMessageId).not.toBe("m11");
    expect(prompt).toContain("turn 3");
    expect(prompt).not.toContain("turn 11");
  });

  it("feeds a previous overlay back in and never puts it in the range", async () => {
    let prompt = "";
    const compact = createCompactFunction({
      summarize: async (received) => {
        prompt = received;
        return "second summary";
      },
      keepRecentTokens: 1
    });
    const messages = conversation(12);
    const overlay = textMessage(
      `${COMPACTION_PREFIX}earlier`,
      "previous summary",
      "assistant"
    );
    messages.splice(4, 0, overlay);
    expect(isCompactionMessage(overlay)).toBe(true);

    const result = await compact(messages);
    expect(result?.fromMessageId).not.toContain(COMPACTION_PREFIX);
    expect(result?.toMessageId).not.toContain(COMPACTION_PREFIX);
    expect(prompt).toContain("previous summary");
  });

  it("returns null when the model produces an empty summary", async () => {
    const compact = createCompactFunction({
      summarize: async () => "   ",
      keepRecentTokens: 1
    });
    expect(await compact(conversation(12))).toBeNull();
  });
});

describe("buildSummaryPrompt", () => {
  it("renders structured tool outputs as JSON", () => {
    const prompt = buildSummaryPrompt(
      [
        {
          id: "m1",
          role: "assistant",
          parts: [
            {
              type: "tool-lookup",
              toolCallId: "tc-1",
              toolName: "lookup",
              state: "output-available",
              input: { id: 7 },
              output: { customer: "ACME", amount: 1200 }
            } as UIMessage["parts"][number]
          ]
        }
      ],
      null,
      10_000
    );
    expect(prompt).toContain('Output: {"customer":"ACME","amount":1200}');
    expect(prompt).not.toContain("[object Object]");
  });
});
