using System.Globalization;
using System.Threading.RateLimiting;
using LostAndFound.Api.Features.Identity;
using Microsoft.AspNetCore.RateLimiting;

namespace LostAndFound.Api.Infrastructure.RateLimiting;

public static class RateLimitingExtensions
{
    public static IServiceCollection AddApplicationRateLimiting(
        this IServiceCollection services)
    {
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode =
                StatusCodes.Status429TooManyRequests;

            options.OnRejected = async (context, cancellationToken) =>
            {
                var response = context.HttpContext.Response;

                var retryAfterSeconds = 60;

                if (context.Lease.TryGetMetadata(
                        MetadataName.RetryAfter,
                        out var retryAfter))
                {
                    retryAfterSeconds = Math.Max(
                        1,
                        (int)Math.Ceiling(retryAfter.TotalSeconds));
                }

                response.StatusCode =
                    StatusCodes.Status429TooManyRequests;

                response.Headers["Retry-After"] =
                    retryAfterSeconds.ToString(
                        CultureInfo.InvariantCulture);

                response.Headers.CacheControl = "no-store";

                await response.WriteAsJsonAsync(
                    new
                    {
                        code = "RATE_LIMIT_EXCEEDED",
                        message = "Too many requests. Please try again later.",
                        retryAfterSeconds
                    },
                    cancellationToken);
            };

            AddUserPolicy(
                options,
                RateLimitPolicies.CreateItem,
                5);

            AddUserPolicy(
                options,
                RateLimitPolicies.UploadPhoto,
                10);

            AddUserPolicy(
                options,
                RateLimitPolicies.CreateConversation,
                10);

            AddUserPolicy(
                options,
                RateLimitPolicies.SendMessage,
                60);

            AddUserPolicy(
                options,
                RateLimitPolicies.SaveSearch,
                15);

            AddUserPolicy(
                options,
                RateLimitPolicies.MatchCount,
                60);

            AddUserPolicy(
                options,
                RateLimitPolicies.WebSocketTicket,
                30);

            AddUserPolicy(
                options,
                RateLimitPolicies.DeleteItem,
                15);

            AddUserPolicy(
                options,
                RateLimitPolicies.MarkReturned,
                15);
        });

        return services;
    }

    private static void AddUserPolicy(
        RateLimiterOptions options,
        string policyName,
        int permitLimit)
    {
        options.AddPolicy<string>(
            policyName,
            context =>
            {
                var userId = context.User.GetUserId();

                var partitionKey = userId.HasValue
                    ? $"user:{userId.Value}"
                    : $"ip:{context.Connection.RemoteIpAddress?.ToString() ?? "unknown"}";

                return RateLimitPartition.GetSlidingWindowLimiter(
                    partitionKey,
                    _ => new SlidingWindowRateLimiterOptions
                    {
                        PermitLimit = permitLimit,

                        Window = TimeSpan.FromMinutes(1),

                        SegmentsPerWindow = 6,

                        QueueLimit = 0,

                        QueueProcessingOrder =
                            QueueProcessingOrder.OldestFirst,

                        AutoReplenishment = true
                    });
            });
    }
}