namespace GeminiStoryEngine.Core;

public sealed record QueueItemResult(int Position, SegmentStatus Status, byte[]? Pcm, string? Error, bool Fatal = false);

public sealed record QueueProgress(int Position, int Completed, int Total, SegmentStatus Status, string? Error);

/// <summary>
/// Sequential generation queue: exactly one Gemini request at a time, in script order.
/// A failed segment never aborts the run (except fatal errors such as a rejected API key, which would
/// fail every remaining request too); cancellation stops before the next segment.
/// </summary>
public sealed class GenerationQueue
{
    /// <summary>Optional pause between requests to stay within API rate limits.</summary>
    public TimeSpan MinInterval { get; set; } = TimeSpan.Zero;

    /// <param name="onResult">
    /// Called right after each segment finishes, before the next request starts, so callers can persist the
    /// audio immediately and never lose finished work if the app is closed or crashes.
    /// </param>
    public async Task<IReadOnlyList<QueueItemResult>> RunAsync(
        IReadOnlyList<SegmentGroup> groups,
        Func<SegmentGroup, CancellationToken, Task<byte[]>> synthesize,
        IProgress<QueueProgress>? progress = null,
        CancellationToken cancellationToken = default,
        Func<QueueItemResult, Task>? onResult = null)
    {
        var results = new List<QueueItemResult>();
        for (var i = 0; i < groups.Count; i++)
        {
            if (cancellationToken.IsCancellationRequested) break;
            var group = groups[i];

            progress?.Report(new QueueProgress(group.Position, i, groups.Count, SegmentStatus.Generating, null));
            QueueItemResult result;
            try
            {
                var pcm = await synthesize(group, cancellationToken).ConfigureAwait(false);
                result = new QueueItemResult(group.Position, SegmentStatus.Done, pcm, null);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                var pending = new QueueItemResult(group.Position, SegmentStatus.Pending, null, null);
                results.Add(pending);
                if (onResult != null) await onResult(pending).ConfigureAwait(false);
                progress?.Report(new QueueProgress(group.Position, i, groups.Count, SegmentStatus.Pending, null));
                break;
            }
            catch (Exception e)
            {
                var fatal = e is GeminiApiException { IsFatal: true };
                result = new QueueItemResult(group.Position, SegmentStatus.Failed, null, e.Message, fatal);
            }

            results.Add(result);
            if (onResult != null) await onResult(result).ConfigureAwait(false);
            progress?.Report(new QueueProgress(group.Position, i + 1, groups.Count, result.Status, result.Error));

            if (result.Fatal) break;

            if (MinInterval > TimeSpan.Zero && i < groups.Count - 1 && !cancellationToken.IsCancellationRequested)
            {
                try { await Task.Delay(MinInterval, cancellationToken).ConfigureAwait(false); }
                catch (OperationCanceledException) { break; }
            }
        }
        return results;
    }
}
