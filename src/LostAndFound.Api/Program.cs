using LostAndFound.Api.Features.Chat.Messages;
using LostAndFound.Api.Features.Identity;
using LostAndFound.Api.Features.Items.Photos;
using LostAndFound.Api.Infrastructure.Persistence;
using LostAndFound.Api.Infrastructure.Storage;
using LostAndFound.Api.Features.Chat;
using LostAndFound.Api.Features.Chat.Live;
using LostAndFound.Api.Infrastructure.HealthChecks;
using LostAndFound.Api.Infrastructure.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Identity.Web;
using MongoDB.Driver;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
// builder.Services.AddHealthChecks();
builder.Services.AddOpenApi();
builder.Services.AddSingleton(TimeProvider.System);


var authMode = builder.Configuration["Auth:Mode"] ?? "Entra";
var useDevAuth = string.Equals(authMode, "Dev", StringComparison.OrdinalIgnoreCase);

if (useDevAuth && !builder.Environment.IsDevelopment())
{
    throw new InvalidOperationException("Auth:Mode=Dev is allowed only in the Development environment.");
}

if (useDevAuth)
{
    builder.Services
        .AddAuthentication(DevAuthenticationHandler.SchemeName)
        .AddScheme<AuthenticationSchemeOptions, DevAuthenticationHandler>(DevAuthenticationHandler.SchemeName, null);
    builder.Services.AddRequiredScopeAuthorization();
}
else
{
    builder.Services
        .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
        .AddMicrosoftIdentityWebApi(builder.Configuration.GetSection("AzureAd"));
}

var allowedDomain = builder.Configuration["Auth:AllowedEmailDomain"];
builder.Services.AddAuthorization(options =>
{
    options.DefaultPolicy = new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .RequireAssertion(context => context.User.HasAllowedDomain(allowedDomain))
        .Build();
});

var connectionString = builder.Configuration.GetConnectionString("Postgres")
    ?? throw new InvalidOperationException("Connection string 'Postgres' is missing.");

builder.Services.AddDbContext<AppDbContext>(options => options.UseNpgsql(connectionString));
builder.Services.AddSingleton<IPhotoStorage, LocalPhotoStorage>();

var mongoConnectionString = builder.Configuration["MongoDb:ConnectionString"];
var mongoDatabaseName = builder.Configuration["MongoDb:DatabaseName"];

if (string.IsNullOrWhiteSpace(mongoConnectionString))
{
    throw new InvalidOperationException("MongoDb:ConnectionString is missing.");
}

if (string.IsNullOrWhiteSpace(mongoDatabaseName))
{
    throw new InvalidOperationException("MongoDb:DatabaseName is missing.");
}

builder.Services.AddSingleton<IMongoClient>(_ => new MongoClient(mongoConnectionString));
builder.Services.AddSingleton<IMongoDatabase>(services =>
    services.GetRequiredService<IMongoClient>().GetDatabase(mongoDatabaseName));
builder.Services.AddSingleton<ChatDbContext>();
builder.Services.AddScoped<ChatMessageService>();
builder.Services.AddSingleton<ChatEvents>();
builder.Services.AddSingleton<ChatTickets>();

builder.Services.AddApplicationRateLimiting();
builder.Services.AddApplicationHealthChecks();

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();

    if (app.Configuration.GetValue("Database:MigrateOnStartup", true))
    {
        using var scope = app.Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<AppDbContext>().Database.MigrateAsync();
    }
}

await ChatIndexes.EnsureCreatedAsync(app.Services.GetRequiredService<ChatDbContext>());

app.UseHttpsRedirection();

app.UseRouting();

app.UseWebSockets(new WebSocketOptions
{
    KeepAliveInterval = TimeSpan.FromSeconds(30)
});

app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.MapControllers();
app.MapApplicationHealthChecks();
app.Run();

public partial class Program;
