using Microsoft.Extensions.Diagnostics.HealthChecks;
using MongoDB.Bson;
using MongoDB.Driver;

namespace LostAndFound.Api.Infrastructure.HealthChecks;

public sealed class MongoHealthCheck(IMongoDatabase database) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        try
        {
            var command = new BsonDocumentCommand<BsonDocument>(
                new BsonDocument("ping", 1));

            var result = await database.RunCommandAsync(
                command,
                cancellationToken: cancellationToken);

            if (!result.TryGetValue("ok", out var ok) ||
                ok.ToDouble() != 1)
            {
                return HealthCheckResult.Unhealthy(
                    "MongoDB returned an unexpected response.");
            }

            return HealthCheckResult.Healthy(
                "MongoDB is available.");
        }
        catch (OperationCanceledException)
            when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception)
        {
            return HealthCheckResult.Unhealthy(
                "MongoDB connection failed.",
                exception);
        }
    }
}