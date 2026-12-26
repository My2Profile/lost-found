using LostAndFound.Api.Features.Items;

namespace LostAndFound.Api.Features.Alerts;

public sealed class SavedSearch
{
    public Guid UserId { get; init; }

    public string Id { get; init; } = string.Empty;

    public string Name { get; init; } = string.Empty;

    public ItemCategory? Category { get; init; }

    public string[] Places { get; init; } = [];

    public string? Query { get; init; }

    public bool BrowserNotifications { get; set; }

    public bool Enabled { get; set; }

    public bool Deleted { get; set; }

    public static readonly string[] CampusPlaces =
        CampusLocation.Buildings.ToArray();

    public const string DefaultPlace =
        CampusLocation.MainBuilding;

    public static string PlaceOf(string cabinet)
    {
        return CampusLocation.ReadLegacyBuilding(cabinet)
            ?? string.Empty;
    }

    public bool Matches(FoundItem item)
    {
        return item.Status == FoundItemStatus.Open &&
               Matches(
                   item.Category,
                   item.Cabinet,
                   item.Name,
                   item.Description);
    }

    public bool Matches(
        ItemCategory category,
        string cabinet,
        string name,
        string? description)
    {
        if (!Enabled || Deleted)
            return false;

        var normalizedCategory =
            NormalizeCategory(category);

        if (Category is { } selectedCategory &&
            NormalizeCategory(selectedCategory) != normalizedCategory)
        {
            return false;
        }

        if (!CampusLocation.Matches(Places, cabinet))
            return false;

        if (string.IsNullOrWhiteSpace(Query))
            return true;

        var text = $"{name} {description}";

        return text.Contains(
            Query.Trim(),
            StringComparison.OrdinalIgnoreCase);
    }

    public static ItemCategory NormalizeCategory(
        ItemCategory category)
    {
        return category == ItemCategory.Accessory
            ? ItemCategory.Other
            : category;
    }
}