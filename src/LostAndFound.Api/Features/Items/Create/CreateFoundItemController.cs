using LostAndFound.Api.Features.Alerts;
using LostAndFound.Api.Features.Identity;
using LostAndFound.Api.Infrastructure.Persistence;
using LostAndFound.Api.Infrastructure.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Identity.Web.Resource;

namespace LostAndFound.Api.Features.Items.Create;

[ApiController]
[Route("api/items")]
[Authorize]
[RequiredScope("access_as_user")]
public sealed class CreateFoundItemController(
    AppDbContext db,
    TimeProvider clock) : ControllerBase
{
    private static readonly TimeSpan ClockSkew =
        TimeSpan.FromMinutes(2);

    [HttpPost]
    [EnableRateLimiting(RateLimitPolicies.CreateItem)]
    [ProducesResponseType<FoundItemDto>(
        StatusCodes.Status201Created)]
    [ProducesResponseType<ValidationProblemDetails>(
        StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> Create(
        CreateFoundItemRequest request,
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        var name = request.Name.Trim();

        var description =
            request.Description?.Trim() ?? string.Empty;

        var heldAt = string.IsNullOrWhiteSpace(request.HeldAt)
            ? null
            : request.HeldAt.Trim();

        var foundAt = request.FoundAt!.Value
            .ToUniversalTime();

        if (name.Length == 0)
        {
            ModelState.AddModelError(
                nameof(request.Name),
                "Say what you found.");
        }

        if (!CampusLocation.TryNormalizeCabinet(
                request.Cabinet,
                out var cabinet))
        {
            ModelState.AddModelError(
                nameof(request.Cabinet),
                "Use a valid building and room, for example Main building, 210.");
        }

        if (foundAt > clock.GetUtcNow() + ClockSkew)
        {
            ModelState.AddModelError(
                nameof(request.FoundAt),
                "The date found cannot be in the future.");
        }

        if (!ModelState.IsValid)
            return ValidationProblem(ModelState);

        var item = new FoundItem(
            userId,
            User.GetDisplayName(),
            name,
            description,
            request.Category!.Value,
            cabinet,
            heldAt,
            foundAt);

        var matches = await SavedSearchMatcher.FindAsync(
            db,
            userId,
            item.Category,
            item.Cabinet,
            item.Name,
            item.Description,
            cancellationToken);

        db.FoundItems.Add(item);

        var notifications = matches.Select(search =>
            new SavedSearchNotification
            {
                UserId = search.UserId,
                SearchId = search.Id,
                SearchName = search.Name,
                ItemId = item.Id,
                CreatedAt = item.CreatedAt,
                BrowserNotifications =
                    search.BrowserNotifications
            });

        db.SavedSearchNotifications.AddRange(notifications);

        await db.SaveChangesAsync(cancellationToken);

        return Created(
            $"/api/items/{item.Id}",
            FoundItemDto.From(item));
    }
}