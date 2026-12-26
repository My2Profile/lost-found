using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Identity.Web.Resource;

namespace LostAndFound.Api.Features.Items;

[ApiController]
[Route("api/locations")]
[Authorize]
[RequiredScope("access_as_user")]
public sealed class LocationsController : ControllerBase
{
    [HttpGet]
    public IActionResult GetLocations()
    {
        return Ok(new
        {
            Buildings = CampusLocation.Buildings,
            RoomRequired = true,
            Examples = new[]
            {
                "Main building, 210",
                "Dorm, 305",
                "New building, 412"
            }
        });
    }
}