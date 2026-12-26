using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace LostAndFound.Api.Infrastructure.HealthChecks;

public static class HealthCheckExtensions
{
    public static IServiceCollection AddApplicationHealthChecks(this IServiceCollection services)
    {
        services.AddHealthChecks()
            .AddCheck<PostgresHealthCheck>(
                name: "postgresql",
                failureStatus: HealthStatus.Unhealthy,
                tags: new[] { "ready", "database" },
                timeout: TimeSpan.FromSeconds(5))

            .AddCheck<MongoHealthCheck>(
                name: "mongodb",
                failureStatus: HealthStatus.Unhealthy,
                tags: new[] { "ready", "database" },
                timeout: TimeSpan.FromSeconds(5));

        return services;
    }

    public static WebApplication MapApplicationHealthChecks(
        this WebApplication app)
    {
        app.MapHealthChecks(
            "/health",
            new HealthCheckOptions
            {
                Predicate = _ => false,
                AllowCachingResponses = false
            })
            .AllowAnonymous();

        app.MapHealthChecks(
            "/health/live",
            new HealthCheckOptions
            {
                Predicate = _ => false,
                AllowCachingResponses = false,
                ResponseWriter = WriteLiveResponse
            })
            .AllowAnonymous();

        app.MapHealthChecks(
            "/health/ready",
            new HealthCheckOptions
            {
                Predicate = check =>
                    check.Tags.Contains("ready"),

                AllowCachingResponses = false,

                ResultStatusCodes =
                {
                    [HealthStatus.Healthy] =
                        StatusCodes.Status200OK,

                    [HealthStatus.Degraded] =
                        StatusCodes.Status503ServiceUnavailable,

                    [HealthStatus.Unhealthy] =
                        StatusCodes.Status503ServiceUnavailable
                },

                ResponseWriter = WriteReadyResponse
            })
            .AllowAnonymous();

        return app;
    }

    private static Task WriteLiveResponse(
        HttpContext context,
        HealthReport report)
    {
        return context.Response.WriteAsJsonAsync(
            new
            {
                status = report.Status.ToString()
            },
            context.RequestAborted);
    }

    private static Task WriteReadyResponse(
        HttpContext context,
        HealthReport report)
    {
        var environment = context.RequestServices
            .GetRequiredService<IHostEnvironment>();

        if (!environment.IsDevelopment())
        {
            return context.Response.WriteAsJsonAsync(
                new
                {
                    status = report.Status.ToString()
                },
                context.RequestAborted);
        }

        var checks = report.Entries
            .ToDictionary(
                entry => entry.Key,
                entry => new
                {
                    status = entry.Value.Status.ToString(),

                    description = entry.Value.Description,

                    durationMs = Math.Round(
                        entry.Value.Duration.TotalMilliseconds,
                        2)
                });

        return context.Response.WriteAsJsonAsync(
            new
            {
                status = report.Status.ToString(),

                durationMs = Math.Round(
                    report.TotalDuration.TotalMilliseconds,
                    2),

                checks
            },
            context.RequestAborted);
    }
}