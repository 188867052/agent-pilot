/** 把 URL 里的 issue key（如 WORKSPACE-38）解析为项目 key 与项目内序号。 */
export function parseIssueKey(raw: string | undefined): { projectKey: string; number: number } | null {
  if (!raw) return null;
  const separator = raw.lastIndexOf("-");
  if (separator <= 0 || separator === raw.length - 1) return null;
  const projectKey = raw.slice(0, separator).toUpperCase();
  const numberText = raw.slice(separator + 1);
  if (!/^\d+$/.test(numberText)) return null;
  const number = Number(numberText);
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  return { projectKey, number };
}
