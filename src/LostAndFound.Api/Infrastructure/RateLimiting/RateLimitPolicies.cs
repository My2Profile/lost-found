namespace LostAndFound.Api.Infrastructure.RateLimiting;

public static class RateLimitPolicies
{
    public const string CreateItem = "create-item";

    public const string UploadPhoto = "upload-photo";

    public const string CreateConversation = "create-conversation";

    public const string SendMessage = "send-message";

    public const string SaveSearch = "save-search";

    public const string MatchCount = "match-count";

    public const string WebSocketTicket = "websocket-ticket";

    public const string DeleteItem = "delete-item";

    public const string MarkReturned = "mark-returned";
}