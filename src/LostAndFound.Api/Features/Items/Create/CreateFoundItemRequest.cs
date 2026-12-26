using System.ComponentModel.DataAnnotations;

namespace LostAndFound.Api.Features.Items.Create;

public sealed class CreateFoundItemRequest
{
    [Required(ErrorMessage = "Say what you found.")]
    [StringLength(150)]
    public string Name { get; init; } = string.Empty;

    [StringLength(1024)]
    public string? Description { get; init; }

    [Required]
    [EnumDataType(typeof(ItemCategory))]
    public ItemCategory? Category { get; init; }

    [Required(ErrorMessage = "Specify the building and room.")]
    [StringLength(100)]
    public string Cabinet { get; init; } = string.Empty;

    [StringLength(50)]
    public string? HeldAt { get; init; }

    [Required]
    public DateTimeOffset? FoundAt { get; init; }
}