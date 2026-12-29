-- AP-310：修复 Release 日志起止时间被按本机时区（+08）多减 8 小时的存量数据。
-- 背景：REST 入参中不带时区的 UTC 字符串被解析为 DateTimeKind.Unspecified，旧代码直接 ToUniversalTime()
-- 在 +08 服务器上会再减 8 小时落库（页面显示比实际早 8 小时）。新代码已统一按「无时区标识视为 UTC」归一化，
-- 这里只修历史数据：以 ReleaseId（UTC 时间戳 yyyyMMddTHHmmssZ）为锚点，
-- 仅当 StartedAtUtc 比 ReleaseId 所指时刻早 6~10 小时（约 -480 分钟）时，把 StartedAtUtc / FinishedAtUtc 加回 8 小时。
-- 幂等：修正后差值回到 0 附近，不会再次命中；非标准 ReleaseId 或不带偏移的记录不受影响。
UPDATE [release].[ReleaseLogs]
SET [StartedAtUtc] = DATEADD(HOUR, 8, [StartedAtUtc]),
    [FinishedAtUtc] = DATEADD(HOUR, 8, [FinishedAtUtc])
WHERE [ReleaseId] LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z'
  AND DATEDIFF(MINUTE,
        TRY_CONVERT(datetime2,
            LEFT([ReleaseId], 4) + '-' + SUBSTRING([ReleaseId], 5, 2) + '-' + SUBSTRING([ReleaseId], 7, 2) + 'T'
            + SUBSTRING([ReleaseId], 10, 2) + ':' + SUBSTRING([ReleaseId], 12, 2) + ':' + SUBSTRING([ReleaseId], 14, 2), 126),
        [StartedAtUtc]) BETWEEN -600 AND -360;
