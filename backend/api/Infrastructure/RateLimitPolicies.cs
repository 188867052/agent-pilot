namespace AgentPilot.Api.Infrastructure;

/// <summary>限流策略名，注册（Program.Services）与使用（Controller）共用同一常量。</summary>
public static class RateLimitPolicies
{
    public const string Login = "login";
    public const int LoginPermitPerMinute = 10;
}
