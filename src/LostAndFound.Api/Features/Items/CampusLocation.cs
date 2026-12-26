using System.Text.RegularExpressions;

namespace LostAndFound.Api.Features.Items;

public static class CampusLocation
{
    public const string MainBuilding = "Main building";
    public const string Dorm = "Dorm";
    public const string NewBuilding = "New building";

    public static IReadOnlyList<string> Buildings { get; } =
        Array.AsReadOnly(new[]
        {
            MainBuilding,
            Dorm,
            NewBuilding
        });

    private static readonly Regex RoomPattern = new(
        @"^[0-9]{1,4}(?:[A-Za-zА-Яа-яЁё]|-[0-9]{1,3})?$",
        RegexOptions.Compiled |
        RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(100));

    public static string? NormalizeBuilding(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;

        var building = value.Trim();

        return Buildings.FirstOrDefault(x =>
            string.Equals(
                x,
                building,
                StringComparison.OrdinalIgnoreCase));
    }

    public static string? NormalizeRoom(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;

        var room = value.Trim().ToUpperInvariant();

        if (room.Length > 10)
            return null;

        return RoomPattern.IsMatch(room)
            ? room
            : null;
    }

    public static string Format(
        string building,
        string room)
    {
        return $"{building}, {room}";
    }

    public static bool TryParse(
        string? value,
        out string building,
        out string room)
    {
        building = string.Empty;
        room = string.Empty;

        if (string.IsNullOrWhiteSpace(value))
            return false;

        var input = value.Trim();

        // Compatibility with the previous frontend format.
        input = input.Replace('·', ',');

        var parts = input.Split(
            ',',
            StringSplitOptions.TrimEntries);

        if (parts.Length != 2)
            return false;

        var normalizedBuilding = NormalizeBuilding(parts[0]);
        var normalizedRoom = NormalizeRoom(parts[1]);

        if (normalizedBuilding is null ||
            normalizedRoom is null)
        {
            return false;
        }

        building = normalizedBuilding;
        room = normalizedRoom;

        return true;
    }

    public static bool TryNormalizeCabinet(
        string? value,
        out string cabinet)
    {
        cabinet = string.Empty;

        if (!TryParse(
                value,
                out var building,
                out var room))
        {
            return false;
        }

        cabinet = Format(building, room);

        return true;
    }

    public static bool TryNormalizeSearchPlace(
        string? value,
        out string place)
    {
        place = string.Empty;

        var building = NormalizeBuilding(value);

        if (building is not null)
        {
            place = building;
            return true;
        }

        return TryNormalizeCabinet(value, out place);
    }

    public static string? ReadLegacyBuilding(
        string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;

        var input = value.Trim();

        if (TryParse(input, out var building, out _))
            return building;

        var head = input
            .Split(new[] { ',', '·' }, 2)[0]
            .Trim();

        if (head.Equals(
                "KBTU Building",
                StringComparison.OrdinalIgnoreCase))
        {
            return MainBuilding;
        }

        if (head.Equals(
                "Dorms",
                StringComparison.OrdinalIgnoreCase))
        {
            return Dorm;
        }

        return NormalizeBuilding(head);
    }

    public static bool Matches(
        IReadOnlyCollection<string> places,
        string cabinet)
    {
        if (places.Count == 0)
            return true;

        if (!TryParse(
                cabinet,
                out var building,
                out var room))
        {
            return false;
        }

        var fullLocation = Format(building, room);

        return places.Any(place =>
            string.Equals(
                place,
                building,
                StringComparison.OrdinalIgnoreCase)
            ||
            string.Equals(
                place,
                fullLocation,
                StringComparison.OrdinalIgnoreCase)
            ||
            (building == Dorm &&
             string.Equals(
                 place,
                 "Dorms",
                 StringComparison.OrdinalIgnoreCase))
            ||
            (building == MainBuilding &&
             string.Equals(
                 place,
                 "KBTU Building",
                 StringComparison.OrdinalIgnoreCase)));
    }
}