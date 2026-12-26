// AP-251：统一引用 SharedKit 1.1.0 后，跨项目通用的基础设施类型直接走共享包命名空间，
// 项目内只保留与业务绑定的薄封装（见各文件注释）。
global using SharedKit.AspNetCore;
global using SharedKit.AspNetCore.Caching;
global using SharedKit.AspNetCore.RateLimiting;
global using SharedKit.Security;
