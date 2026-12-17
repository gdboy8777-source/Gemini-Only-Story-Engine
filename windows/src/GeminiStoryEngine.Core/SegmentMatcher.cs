namespace GeminiStoryEngine.Core;

/// <summary>State of one request group that can be carried over when the script changes.</summary>
public sealed record SegmentSnapshot(string ContentKey, SegmentStatus Status, string? AudioPath, string? VoiceSig, string? Error = null);

public sealed record MatchResult(IReadOnlyList<SegmentSnapshot> Segments, IReadOnlyList<string> OrphanedAudio);

/// <summary>
/// After the script is edited, re-attaches already generated audio to the groups whose text and voices did not
/// change, so only edited passages need to be generated again.
/// </summary>
public static class SegmentMatcher
{
    public static MatchResult Match(
        IReadOnlyList<SegmentSnapshot> previous,
        IReadOnlyList<SegmentGroup> groups,
        Func<SegmentGroup, string> signature,
        Func<string, bool>? fileExists = null)
    {
        fileExists ??= _ => true;
        var claimed = new bool[previous.Count];
        var result = new List<SegmentSnapshot>(groups.Count);

        foreach (var group in groups)
        {
            var key = group.ContentKey;
            var sig = signature(group);

            bool Usable(int i) =>
                !claimed[i] && previous[i].ContentKey == key && previous[i].VoiceSig == sig &&
                ((previous[i].Status == SegmentStatus.Done && previous[i].AudioPath != null && fileExists(previous[i].AudioPath!)) ||
                 previous[i].Status == SegmentStatus.Failed);

            // Prefer the same position, otherwise any unclaimed segment with identical content and voices.
            var index = -1;
            if (group.Position < previous.Count && Usable(group.Position))
            {
                index = group.Position;
            }
            else
            {
                for (var i = 0; i < previous.Count; i++)
                {
                    if (Usable(i)) { index = i; break; }
                }
            }

            if (index < 0)
            {
                result.Add(new SegmentSnapshot(key, SegmentStatus.Pending, null, sig));
                continue;
            }

            claimed[index] = true;
            var old = previous[index];
            result.Add(old.Status == SegmentStatus.Done
                ? new SegmentSnapshot(key, SegmentStatus.Done, old.AudioPath, sig)
                : new SegmentSnapshot(key, SegmentStatus.Failed, null, sig, old.Error));
        }

        var orphaned = new List<string>();
        var kept = new HashSet<string>(result.Where(r => r.AudioPath != null).Select(r => r.AudioPath!), StringComparer.OrdinalIgnoreCase);
        foreach (var old in previous)
        {
            if (old.AudioPath != null && !kept.Contains(old.AudioPath)) orphaned.Add(old.AudioPath);
        }
        return new MatchResult(result, orphaned);
    }
}
