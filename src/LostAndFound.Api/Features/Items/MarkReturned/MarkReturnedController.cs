using LostAndFound.Api.Features.Identity;
using LostAndFound.Api.Infrastructure.Persistence;
using LostAndFound.Api.Infrastructure.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Identity.Web.Resource;

namespace LostAndFound.Api.Features.Items.MarkReturned;

[ApiController]
[Route("api/items")]
[Authorize]
[RequiredScope("access_as_user")]
public sealed class MarkReturnedController(
    AppDbContext db) : ControllerBase
{
    [HttpPatch("{id:guid}/returned")]
    [EnableRateLimiting(RateLimitPolicies.MarkReturned)]
    public async Task<IActionResult> MarkReturned(
        Guid id,
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        var item = await db.FoundItems
            .AsNoTracking()
            .Where(x => x.Id == id)
            .Select(x => new
            {
                x.UserFoundId,
                x.Status
            })
            .SingleOrDefaultAsync(cancellationToken);

        if (item is null)
            return NotFound();

        if (item.UserFoundId != userId)
            return Forbid();

        if (item.Status == FoundItemStatus.Returned)
            return NoContent();

        var updated = await db.FoundItems
            .Where(x =>
                x.Id == id &&
                x.UserFoundId == userId &&
                x.Status == FoundItemStatus.Open)
            .ExecuteUpdateAsync(
                setters => setters.SetProperty(
                    x => x.Status,
                    FoundItemStatus.Returned),
                cancellationToken);

        if (updated > 0)
            return NoContent();

        var alreadyReturned = await db.FoundItems
            .AnyAsync(x =>
                    x.Id == id &&
                    x.UserFoundId == userId &&
                    x.Status == FoundItemStatus.Returned,
                cancellationToken);

        return alreadyReturned
            ? NoContent()
            : NotFound();
    }
}