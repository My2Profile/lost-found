using System.ComponentModel.DataAnnotations;
using LostAndFound.Api.Features.Identity;
using LostAndFound.Api.Features.Items;
using LostAndFound.Api.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Identity.Web.Resource;
using LostAndFound.Api.Infrastructure.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

namespace LostAndFound.Api.Features.Alerts;

[ApiController]
[Route("api/alerts")]
[Authorize]
[RequiredScope("access_as_user")]
public sealed class AlertsController(AppDbContext db) : ControllerBase
{
    [HttpPut("searches/{id}")]
    [EnableRateLimiting(RateLimitPolicies.MatchCount)]
    public async Task<IActionResult> Save(
        [RegularExpression("^[a-zA-Z0-9_-]{1,64}$")]
        string id,
        SaveSearchRequest request,
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        var name = request.Name.Trim();

        if (name.Length == 0)
        {
            ModelState.AddModelError(
                nameof(request.Name),
                "Search name is required.");
        }

        var normalizedPlaces = new HashSet<string>(
            StringComparer.OrdinalIgnoreCase);

        foreach (var value in request.Places)
        {
            if (!CampusLocation.TryNormalizeSearchPlace(
                    value,
                    out var place))
            {
                ModelState.AddModelError(
                    nameof(request.Places),
                    "Select a valid building or building and room.");

                continue;
            }

            normalizedPlaces.Add(place);
        }

        if (!ModelState.IsValid)
            return ValidationProblem(ModelState);

        var places = normalizedPlaces
            .OrderBy(x => x)
            .ToArray();

        var query = string.IsNullOrWhiteSpace(request.Query)
            ? null
            : request.Query.Trim();

        var category = request.Category is { } selected
            ? (int?)SavedSearch.NormalizeCategory(selected)
            : null;

        await db.Database.ExecuteSqlInterpolatedAsync(
            $"""
            INSERT INTO "SavedSearches"
            (
                "UserId",
                "Id",
                "Name",
                "Category",
                "Places",
                "Query",
                "BrowserNotifications",
                "Enabled",
                "Deleted"
            )
            VALUES
            (
                {userId},
                {id},
                {name},
                {category},
                {places},
                {query},
                {request.BrowserNotifications},
                {request.Enabled},
                FALSE
            )
            ON CONFLICT ("UserId", "Id")
            DO UPDATE SET
                "Name" = EXCLUDED."Name",
                "Category" = EXCLUDED."Category",
                "Places" = EXCLUDED."Places",
                "Query" = EXCLUDED."Query",
                "BrowserNotifications" =
                    EXCLUDED."BrowserNotifications",
                "Enabled" = EXCLUDED."Enabled",
                "Deleted" = FALSE
            """,
            cancellationToken);

        return NoContent();
    }

    [HttpPost("match-count")]
    [EnableRateLimiting(RateLimitPolicies.SaveSearch)]
    public async Task<IActionResult> MatchCount(
        MatchCountRequest request,
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        if (!CampusLocation.TryNormalizeCabinet(
                request.Cabinet,
                out var cabinet))
        {
            ModelState.AddModelError(
                nameof(request.Cabinet),
                "Specify a valid building and room.");

            return ValidationProblem(ModelState);
        }

        var matches = await SavedSearchMatcher.FindAsync(
            db,
            userId,
            request.Category,
            cabinet,
            request.Name?.Trim() ?? string.Empty,
            request.Description?.Trim(),
            cancellationToken);

        return Ok(new
        {
            Count = matches.Count,
            UserCount = matches
                .Select(s => s.UserId)
                .Distinct()
                .Count()
        });
    }

    [HttpGet]
    public async Task<IActionResult> List(
        [FromQuery, Range(1, 1000000)]
        int page = 1,
        [FromQuery, Range(1, 100)]
        int pageSize = 100,
        CancellationToken cancellationToken = default)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        var inbox = db.SavedSearchNotifications.AsNoTracking().Where(n =>
                n.UserId == userId &&
                n.Item.Status != FoundItemStatus.Deleted);

        var searches = await db.SavedSearches.AsNoTracking().Where(s =>
                s.UserId == userId &&
                !s.Deleted).OrderBy(s => s.Name).ThenBy(s => s.Id)
            .Select(s => new
            {
                s.Id,
                s.Name,
                s.Category,
                s.Places,
                s.Query,
                s.BrowserNotifications,
                s.Enabled,

                NewMatches = inbox.Count(n =>
                    n.SearchId == s.Id &&
                    !n.SeenInSearch &&
                    n.Item.Status == FoundItemStatus.Open)
            })
            .ToListAsync(cancellationToken);

        var notifications = await inbox
            .OrderByDescending(n => n.CreatedAt)
            .ThenByDescending(n => n.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(n => new
            {
                n.Id,
                n.SearchId,
                n.SearchName,

                ItemId = n.ItemId,
                ItemNumber = n.Item.Number,
                ItemName = n.Item.Name,
                ItemStatus = n.Item.Status,

                n.Item.Cabinet,
                n.CreatedAt,
                n.BrowserNotifications,
                n.Read,

                IsAvailable =
                    n.Item.Status == FoundItemStatus.Open
            })
            .ToListAsync(cancellationToken);

        var unreadCount = await inbox
            .CountAsync(
                n => !n.Read,
                cancellationToken);

        var totalCount = await inbox
            .CountAsync(cancellationToken);

        return Ok(new
        {
            Searches = searches,
            Notifications = notifications,
            UnreadCount = unreadCount,
            TotalCount = totalCount,
            Page = page,
            PageSize = pageSize,
            HasMore = page * pageSize < totalCount
        });
    }

    [HttpPatch("searches/{id}")]
    public async Task<IActionResult> UpdateSearch(
        string id,
        UpdateSearchRequest request,
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        if (request.Enabled is null &&
            request.BrowserNotifications is null)
        {
            return BadRequest(new
            {
                message = "Specify at least one setting."
            });
        }

        var updated = await db.SavedSearches
            .Where(s =>
                s.UserId == userId &&
                s.Id == id &&
                !s.Deleted)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(
                        s => s.Enabled,
                        s => request.Enabled ?? s.Enabled)
                    .SetProperty(
                        s => s.BrowserNotifications,
                        s => request.BrowserNotifications
                             ?? s.BrowserNotifications),
                cancellationToken);

        if (updated == 0)
            return NotFound();

        return NoContent();
    }

    [HttpDelete("searches/{id}")]
    public async Task<IActionResult> DeleteSearch(
        string id,
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        await db.SavedSearches
            .Where(s =>
                s.UserId == userId &&
                s.Id == id &&
                !s.Deleted)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(s => s.Deleted, true)
                    .SetProperty(s => s.Enabled, false),
                cancellationToken);

        return NoContent();
    }

    [HttpPatch("notifications/{id:guid}/read")]
    public async Task<IActionResult> MarkRead(
        Guid id,
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        await db.SavedSearchNotifications
            .Where(n =>
                n.UserId == userId &&
                n.Id == id &&
                !n.Read)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(n => n.Read, true),
                cancellationToken);

        return NoContent();
    }

    [HttpPatch("notifications/read")]
    public async Task<IActionResult> MarkAllRead(
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        await db.SavedSearchNotifications
            .Where(n =>
                n.UserId == userId &&
                !n.Read)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(n => n.Read, true),
                cancellationToken);

        return NoContent();
    }

    [HttpPatch("searches/{id}/seen")]
    public async Task<IActionResult> MarkMatchesSeen(
        string id,
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        await db.SavedSearchNotifications
            .Where(n =>
                n.UserId == userId &&
                n.SearchId == id &&
                !n.SeenInSearch)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(n => n.SeenInSearch, true),
                cancellationToken);

        return NoContent();
    }
}

public sealed record SaveSearchRequest(
    [Required, StringLength(250)]
    string Name,

    [EnumDataType(typeof(ItemCategory))]
    ItemCategory? Category,

    [Required, MaxLength(30)]
    string[] Places,

    [StringLength(250)]
    string? Query,

    bool BrowserNotifications,

    bool Enabled);

public sealed record MatchCountRequest(
    [StringLength(150)]
    string? Name,

    [StringLength(1024)]
    string? Description,

    [Required, EnumDataType(typeof(ItemCategory))]
    ItemCategory Category,

    [Required, StringLength(100)]
    string Cabinet);

public sealed record UpdateSearchRequest(
    bool? Enabled,
    bool? BrowserNotifications);