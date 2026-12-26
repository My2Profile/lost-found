using LostAndFound.Api.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace LostAndFound.Api.Infrastructure.HealthChecks;

public sealed class PostgresHealthCheck( AppDbContext db) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        try
        {
            var connected = await db.Database
                .CanConnectAsync(cancellationToken);

            if (!connected)
            {
                return HealthCheckResult.Unhealthy(
                    "PostgreSQL is unavailable.");
            }

            return HealthCheckResult.Healthy(
                "PostgreSQL is available.");
        }
        catch (OperationCanceledException)
            when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception)
        {
            return HealthCheckResult.Unhealthy(
                "PostgreSQL connection failed.",
                exception);
        }
    }
}