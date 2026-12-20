export type UsageInfo = { inputTokens: number; outputTokens: number; totalTokens: number };

/** What the AI SDK reports for a call (`totalUsage` sums every step of a tool loop), as plain numbers. */
export const usageOf = (u: { totalTokens?: number; inputTokens?: number; outputTokens?: number } | undefined): UsageInfo => {
  const inputTokens = u?.inputTokens ?? 0;
  const outputTokens = u?.outputTokens ?? 0;
  return { inputTokens, outputTokens, totalTokens: u?.totalTokens ?? inputTokens + outputTokens };
};
