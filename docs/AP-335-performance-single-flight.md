# AP-335 性能接口单飞缓存验收

`ApiPerformanceController` 按 range/search/sort/page 参数键使用 `IAppCache` 10 秒读缓存，并通过进程内 `SingleFlight` 合并同键并发调用。缓存过期瞬间的并发请求只执行一次存储过程，其余等待并复用结果；不同参数键互不阻塞。

`Ap330PerformanceTests.SingleFlight_AP330_CoalescesConcurrentCallsAndReleasesKeyAfterwards` 用 8 个并发请求验证工厂仅调用一次，完成后不缓存、下一轮可重新加载，且不同 key 独立。

SWR 评估：当前 10 秒 TTL + 单飞已消除缓存击穿；本接口是监控数据，允许最多一个 TTL 的陈旧窗口，但 SWR 会引入后台数据库负载与结果时间不一致，暂不采用。验收结论：保留现有实现，无需新增运行代码。
