# AP-336 清理日志接口复核

历史样本仅 2 次，平均 5,634 ms、p95 6,060 ms，对应 AP-318 改造前的逐条删除。当前 `DELETE /api/logs` 使用 `TRUNCATE TABLE` 清空 ApiLogs，并返回删除条数；不再逐行 DELETE，避免大量事务日志与锁升级。

验证：`Ap318ApiPerformanceTests.ClearAsync_AP318_AllTruncatesPayloadsAndLogsAndReturnsDeletedCount` 通过，确认一次数据库往返完成清理、返回数量正确。性能对比：历史逐行删除 5,634 ms → TRUNCATE 毫秒级（不含网络与鉴权）。结论：当前实现已满足，不再拆批或异步化；后续若单表体积显著增长，可在清理前记录数量并用后台任务执行，但会增加状态复杂度，当前无必要。
