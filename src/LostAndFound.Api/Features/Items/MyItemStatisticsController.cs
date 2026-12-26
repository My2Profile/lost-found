using LostAndFound.Api.Features.Identity;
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
public sealed class MyItemStatisticsController(AppDbContext db) : ControllerBase
{
    [HttpGet("my-stats")]
    public async Task<IActionResult> GetMyStatistics(
        CancellationToken cancellationToken)
    {
        if (User.GetUserId() is not { } userId)
            return Unauthorized();

        var statistics = await db.FoundItems
            .AsNoTracking()
            .Where(x => x.UserFoundId == userId)
            .GroupBy(x => x.UserFoundId)
            .Select(group => new
            {
                Total = group.Count(),

                Open = group.Count(x =>
                    x.Status == FoundItemStatus.Open),

                Returned = group.Count(x =>
                    x.Status == FoundItemStatus.Returned)
            })
            .SingleOrDefaultAsync(cancellationToken);

        var total = statistics?.Total ?? 0;
        var open = statistics?.Open ?? 0;
        var returned = statistics?.Returned ?? 0;

        var returnRate = total == 0 ? 0 : Math.Round(returned * 100.0 / total,1);

        return Ok(new
        {
            Total = total,
            Open = open,
            Returned = returned,
            ReturnRate = returnRate
        });
    }
}