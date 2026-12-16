namespace GeminiStoryEngine.Core;

public sealed record QueueItemResult(int Position, SegmentStatus Status, byte[]? Pcm, string? Error);

public sealed record QueueProgress(int Position, int Completed, int Total, SegmentStatus Status, string? Error);

/// <summary>
/// Sequential generation queue: exactly one Gemini request at a time, in script order.
/// A failed segment never aborts the run; cancellation stops before the next segment.
/// </summary>
public sealed class GenerationQueue
{
    /// <summary>Optional pause between requests to stay within API rate limits.</summary>
    public TimeSpan MinInterval { get; set; } = TimeSpan.Zero;

    public async Task<IReadOnlyList<QueueItemResult>> RunAsync(
        IReadOnlyList<SegmentGroup> groups,
        Func<SegmentGroup, CancellationToken, Task<byte[]>> synthesize,
        IProgress<QueueProgress>? progress = null,
        CancellationToken cancellationToken = default)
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
                results.Add(new QueueItemResult(group.Position, SegmentStatus.Pending, null, null));
                progress?.Report(new QueueProgress(group.Position, i, groups.Count, SegmentStatus.Pending, null));
                break;
            }
            catch (Exception e)
            {
                result = new QueueItemResult(group.Position, SegmentStatus.Failed, null, e.Message);
            }

            results.Add(result);
            progress?.Report(new QueueProgress(group.Position, i + 1, groups.Count, result.Status, result.Error));

            if (MinInterval > TimeSpan.Zero && i < groups.Count - 1 && !cancellationToken.IsCancellationRequested)
            {
                try { await Task.Delay(MinInterval, cancellationToken).ConfigureAwait(false); }
                catch (OperationCanceledException) { break; }
            }
        }
        return results;
    }
}
