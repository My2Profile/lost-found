using System.ComponentModel.DataAnnotations;
using LostAndFound.Api.Features.Identity;
using LostAndFound.Api.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Identity.Web.Resource;

namespace LostAndFound.Api.Features.Items.Search;

[ApiController]
[Route("api/items")]
[Authorize]
[RequiredScope("access_as_user")]
public sealed class SearchFoundItemsController(
    AppDbContext db,
    TimeProvider clock) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Search(
        [FromQuery] SearchFoundItemsRequest request,
        CancellationToken cancellationToken)
    {
        var query = db.FoundItems.AsNoTracking();

        if (request.Category is { } category)
        {
            if (category == ItemCategory.Other ||
                category == ItemCategory.Accessory)
            {
                query = query.Where(x =>
                    x.Category == ItemCategory.Other ||
                    x.Category == ItemCategory.Accessory);
            }
            else
            {
                query = query.Where(x =>
                    x.Category == category);
            }
        }

        if (request.Status is { } status)
        {
            query = query.Where(x =>
                x.Status == status);
        }
        else if (!request.Mine)
        {
            query = query.Where(x =>
                x.Status == FoundItemStatus.Open);
        }

        if (request.Mine)
        {
            if (User.GetUserId() is not { } userId)
                return Unauthorized();

            query = query.Where(x =>
                x.UserFoundId == userId);
        }

        if (!string.IsNullOrWhiteSpace(request.Cabinet) &&
            (!string.IsNullOrWhiteSpace(request.Building) ||
             !string.IsNullOrWhiteSpace(request.Room)))
        {
            ModelState.AddModelError(
                nameof(request.Cabinet),
                "Use either cabinet or building and room.");

            return ValidationProblem(ModelState);
        }

        if (!string.IsNullOrWhiteSpace(request.Cabinet))
        {
            var original = request.Cabinet.Trim();

            if (CampusLocation.TryParse(
                    original,
                    out var parsedBuilding,
                    out var parsedRoom))
            {
                query = FilterLocation(
                    query,
                    parsedBuilding,
                    parsedRoom);
            }
            else
            {
                // Exact lookup for older records.
                query = query.Where(x =>
                    x.Cabinet == original);
            }
        }

        string? building = null;
        string? room = null;

        if (!string.IsNullOrWhiteSpace(request.Building))
        {
            building = CampusLocation.NormalizeBuilding(
                request.Building);

            if (building is null)
            {
                ModelState.AddModelError(
                    nameof(request.Building),
                    "Unknown building.");
            }
        }

        if (!string.IsNullOrWhiteSpace(request.Room))
        {
            room = CampusLocation.NormalizeRoom(
                request.Room);

            if (room is null)
            {
                ModelState.AddModelError(
                    nameof(request.Room),
                    "Invalid room number.");
            }
        }

        if (!ModelState.IsValid)
            return ValidationProblem(ModelState);

        if (building is not null)
        {
            query = FilterLocation(
                query,
                building,
                room);
        }
        else if (room is not null)
        {
            var main = CampusLocation.Format(
                CampusLocation.MainBuilding,
                room);

            var dorm = CampusLocation.Format(
                CampusLocation.Dorm,
                room);

            var newBuilding = CampusLocation.Format(
                CampusLocation.NewBuilding,
                room);

            var oldMain = $"Main building · {room}";
            var oldKbtu = $"KBTU Building · {room}";
            var oldDorm = $"Dorms · {room}";
            var oldNew = $"New building · {room}";

            query = query.Where(x =>
                x.Cabinet == main ||
                x.Cabinet == dorm ||
                x.Cabinet == newBuilding ||
                x.Cabinet == oldMain ||
                x.Cabinet == oldKbtu ||
                x.Cabinet == oldDorm ||
                x.Cabinet == oldNew);
        }

        if (!string.IsNullOrWhiteSpace(request.Q))
        {
            var text = EscapeLike(request.Q.Trim());
            var pattern = $"%{text}%";

            query = query.Where(x =>
                EF.Functions.ILike(
                    x.Name,
                    pattern,
                    "\\") ||
                EF.Functions.ILike(
                    x.Description ?? string.Empty,
                    pattern,
                    "\\"));
        }

        if (request.Period is { } period)
        {
            var now = clock.GetUtcNow();

            var offset = TimeSpan.FromHours(5);

            var since = period switch
            {
                ItemTimePeriod.Today =>
                    new DateTimeOffset(
                        now.ToOffset(offset).Date,
                        offset)
                    .ToUniversalTime(),

                ItemTimePeriod.Last7Days =>
                    now.AddDays(-7),

                ItemTimePeriod.Last30Days =>
                    now.AddDays(-30),

                _ => throw new InvalidOperationException()
            };

            var latestAllowed = now.AddMinutes(2);

            query = query.Where(x =>
                x.FoundAt >= since &&
                x.FoundAt <= latestAllowed);
        }

        var totalCount = await query
            .CountAsync(cancellationToken);

        var items = await query
            .OrderByDescending(x => x.CreatedAt)
            .ThenByDescending(x => x.Number)
            .Skip((request.Page - 1) * request.PageSize)
            .Take(request.PageSize)
            .Select(FoundItemDto.Projection)
            .ToListAsync(cancellationToken);

        return Ok(new SearchFoundItemsResponse(
            items,
            totalCount,
            request.Page,
            request.PageSize));
    }

    private static IQueryable<FoundItem> FilterLocation(
        IQueryable<FoundItem> query,
        string building,
        string? room)
    {
        var legacyBuilding = building switch
        {
            CampusLocation.MainBuilding => "KBTU Building",
            CampusLocation.Dorm => "Dorms",
            _ => building
        };

        if (room is not null)
        {
            var cabinet =
                CampusLocation.Format(building, room);

            var oldCabinet = $"{building} · {room}";

            var legacyCabinet =
                $"{legacyBuilding} · {room}";

            return query.Where(x =>
                x.Cabinet == cabinet ||
                x.Cabinet == oldCabinet ||
                x.Cabinet == legacyCabinet);
        }

        var prefix = $"{building}, ";
        var oldPrefix = $"{building} · ";
        var legacyPrefix = $"{legacyBuilding} · ";

        return query.Where(x =>
            x.Cabinet == building ||
            x.Cabinet.StartsWith(prefix) ||
            x.Cabinet.StartsWith(oldPrefix) ||
            x.Cabinet.StartsWith(legacyPrefix));
    }

    private static string EscapeLike(string value)
    {
        return value
            .Replace("\\", "\\\\")
            .Replace("%", "\\%")
            .Replace("_", "\\_");
    }
}

public enum ItemTimePeriod
{
    Today,
    Last7Days,
    Last30Days
}

public sealed class SearchFoundItemsRequest
{
    [EnumDataType(typeof(ItemCategory))]
    public ItemCategory? Category { get; init; }

    [EnumDataType(typeof(FoundItemStatus))]
    public FoundItemStatus? Status { get; init; }

    [EnumDataType(typeof(ItemTimePeriod))]
    public ItemTimePeriod? Period { get; init; }

    [StringLength(100)]
    public string? Cabinet { get; init; }

    [StringLength(50)]
    public string? Building { get; init; }

    [StringLength(10)]
    public string? Room { get; init; }

    [StringLength(250)]
    public string? Q { get; init; }

    public bool Mine { get; init; }

    [Range(1, 1_000_000)]
    public int Page { get; init; } = 1;

    [Range(1, 100)]
    public int PageSize { get; init; } = 20;
}

public sealed record SearchFoundItemsResponse(
    IReadOnlyList<FoundItemDto> Items,
    int TotalCount,
    int Page,
    int PageSize);