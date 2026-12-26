namespace LostAndFound.Api.Features.Items;

public class FoundItem
{
    public const string DefaultHeldAt = "With finder";

    public Guid Id { get; private set; }

    public int Number { get; private set; }

    public Guid UserFoundId { get; private set; }

    public string FinderName { get; private set; } = string.Empty;

    public string Name { get; private set; } = string.Empty;
    public string Description { get; private set; } = string.Empty;
    public ItemCategory Category { get; private set; }


    public string Cabinet { get; private set; } = string.Empty;

    public string HeldAt { get; private set; } = DefaultHeldAt;

    public FoundItemStatus Status { get; private set; }
    public DateTimeOffset FoundAt { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public string? PhotoKey { get; private set; }

    private FoundItem()
    { }

    public FoundItem(
        Guid userFoundId,
        string finderName,
        string name,
        string description,
        ItemCategory category,
        string cabinet,
        string? heldAt,
        DateTimeOffset foundAt,
        string? photoKey = null)
    {
        Id = Guid.NewGuid();
        UserFoundId = userFoundId;
        FinderName = finderName;
        Name = name;
        Description = description;
        Category = category;
        Cabinet = cabinet;
        HeldAt = string.IsNullOrWhiteSpace(heldAt) ? DefaultHeldAt : heldAt.Trim();
        Status = FoundItemStatus.Open;
        FoundAt = foundAt.ToUniversalTime();
        CreatedAt = DateTimeOffset.UtcNow;
        PhotoKey = photoKey;
    }

    public void MarkReturned()
    {
        Status = FoundItemStatus.Returned;
    }

    public void SetPhoto(string photoKey)
    {
        if (string.IsNullOrWhiteSpace(photoKey))
            throw new ArgumentException("Photo key cannot be empty.", nameof(photoKey));

        PhotoKey = photoKey;
    }
}
