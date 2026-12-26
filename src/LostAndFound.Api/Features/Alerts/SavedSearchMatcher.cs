using LostAndFound.Api.Features.Items;
using LostAndFound.Api.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace LostAndFound.Api.Features.Alerts;

public static class SavedSearchMatcher
{
    public static async Task<List<SavedSearch>> FindAsync(
        AppDbContext db,
        Guid authorId,
        ItemCategory category,
        string cabinet,
        string name,
        string? description,
        CancellationToken cancellationToken)
    {
        if (!CampusLocation.TryParse(
                cabinet,
                out var building,
                out var room))
        {
            return [];
        }

        var normalizedCategory =
            SavedSearch.NormalizeCategory(category);

        var fullLocation =
            CampusLocation.Format(building, room);

        var legacyBuilding = building switch
        {
            CampusLocation.MainBuilding => "KBTU Building",
            CampusLocation.Dorm => "Dorms",
            _ => building
        };

        var query = db.SavedSearches
            .AsNoTracking()
            .Where(s =>
                s.Enabled &&
                !s.Deleted &&
                s.UserId != authorId);

        if (normalizedCategory == ItemCategory.Other)
        {
            query = query.Where(s =>
                s.Category == null ||
                s.Category == ItemCategory.Other ||
                s.Category == ItemCategory.Accessory);
        }
        else
        {
            query = query.Where(s =>
                s.Category == null ||
                s.Category == normalizedCategory);
        }

        query = query.Where(s =>
            s.Places.Length == 0 ||
            s.Places.Contains(building) ||
            s.Places.Contains(fullLocation) ||
            s.Places.Contains(legacyBuilding));

        var candidates = await query
            .ToListAsync(cancellationToken);

        return candidates
            .Where(s => s.Matches(
                category,
                fullLocation,
                name,
                description))
            .ToList();
    }
}