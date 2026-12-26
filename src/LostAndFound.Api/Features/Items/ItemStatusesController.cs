using System.ComponentModel.DataAnnotations;
using LostAndFound.Api.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Identity.Web.Resource;

namespace LostAndFound.Api.Features.Items;

[ApiController]
[Route("api/items")]
[Authorize]
[RequiredScope("access_as_user")]
public sealed class ItemStatusesController(AppDbContext db) : ControllerBase
{
    [HttpPost("statuses")]
    public async Task<IActionResult> GetStatuses(
        ItemStatusesRequest request,
        CancellationToken cancellationToken)
    {
        if (request.Ids.Any(id => id == Guid.Empty))
        {
            ModelState.AddModelError(
                nameof(request.Ids),
                "Item ID cannot be empty.");

            return ValidationProblem(ModelState);
        }

        var ids = request.Ids
            .Distinct()
            .ToArray();

        var items = await db.FoundItems
            .AsNoTracking()
            .Where(x => ids.Contains(x.Id))
            .Select(x => new
            {
                x.Id,
                x.Number,
                x.Status,

                IsAvailable =
                    x.Status == FoundItemStatus.Open
            })
            .ToListAsync(cancellationToken);

        var foundIds = items
            .Select(x => x.Id)
            .ToHashSet();

        var missingIds = ids
            .Where(id => !foundIds.Contains(id))
            .ToArray();

        return Ok(new
        {
            Items = items,
            MissingIds = missingIds
        });
    }
}

public sealed record ItemStatusesRequest(
    [Required, MinLength(1), MaxLength(100)]
    Guid[] Ids);