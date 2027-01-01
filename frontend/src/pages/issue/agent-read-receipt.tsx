import type { AgentCommentReadDto } from "../../lib/types";

interface AgentReadReceiptProps {
  reads?: AgentCommentReadDto[];
}

/** AP-348：低干扰的 AI 已读回执；已读不等于已处理。 */
export function AgentReadReceipt({ reads }: AgentReadReceiptProps) {
  if (!reads?.length) return null;
  const sorted = [...reads].sort((a, b) => a.readAtUtc.localeCompare(b.readAtUtc));
  const latest = sorted[sorted.length - 1];
  const names = sorted.map((read) => read.agentName);
  const summary = names.length === 1 ? `${names[0]} 已读` : `${names.length} 个 Agent 已读`;
  const detail = sorted.map((read) => `${read.agentName}：${new Date(read.readAtUtc).toLocaleString()}`).join("\n");

  return (
    <span className="agent-read-receipt" title={detail} role="img" aria-label={`${summary}，不代表已处理`}>
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
        <path
          d="m2.5 8 3.2 3.2L13.5 4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {summary}
      <span className="sr-only">最后读取时间 {new Date(latest.readAtUtc).toLocaleString()}</span>
    </span>
  );
}
