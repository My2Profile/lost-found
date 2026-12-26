using LostAndFound.Api.Features.Identity;
using LostAndFound.Api.Infrastructure.Persistence;
using LostAndFound.Api.Infrastructure.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Identity.Web.Resource;

namespace LostAndFound.Api.Features.Items.Delete;

[ApiController]
[Route("api/items")]
[Authorize]
[RequiredScope("access_as_user")]
public sealed class DeleteFoundItemController(AppDbContext db) : ControllerBase
{
    [HttpDelete("{id:guid}")]
    [EnableRateLimiting(RateLimitPolicies.DeleteItem)]
    public async Task<IActionResult> Delete(
        Guid id,
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        var query = db.FoundItems
            .IgnoreQueryFilters()
            .Where(x => x.Id == id);

        var item = await query
            .AsNoTracking()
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

        if (item.Status == FoundItemStatus.Deleted)
            return NoContent();

        await query
            .Where(x =>
                x.UserFoundId == userId &&
                x.Status != FoundItemStatus.Deleted)
            .ExecuteUpdateAsync(
                setters => setters.SetProperty(
                    x => x.Status,
                    FoundItemStatus.Deleted),
                cancellationToken);

        return NoContent();
    }
}