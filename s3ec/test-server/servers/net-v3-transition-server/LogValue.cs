namespace NetV3TransitionServer;

/// <summary>
/// Request values for log entries. Line breaks are removed, so a value sent to
/// the server can't add a fake line to its log.
/// </summary>
internal static class LogValue
{
    public static string? Of(string? value) => value?.ReplaceLineEndings(string.Empty);
}
