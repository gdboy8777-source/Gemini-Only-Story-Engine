using Microsoft.Data.Sqlite;

namespace GeminiStoryEngine.Core.Data;

public sealed record StoredStory(long Id, string Title, string Script, DateTime CreatedUtc, int MaxChars = 1500, DateTime? UpdatedUtc = null);

public sealed record StoredSegment(
    long Id,
    long StoryId,
    int Position,
    string Speakers,
    string Text,
    SegmentStatus Status,
    string? AudioPath,
    string? Error,
    string? VoiceSig = null)
{
    /// <summary>Same identity as <see cref="SegmentGroup.ContentKey"/>.</summary>
    public string ContentKey => Speakers + "\u001F" + Text;
}

/// <summary>SQLite persistence for the character/voice library, stories, generated segments and settings.</summary>
public sealed class StoryDatabase
{
    private readonly string _connectionString;

    public StoryDatabase(string databasePath)
    {
        var directory = Path.GetDirectoryName(Path.GetFullPath(databasePath));
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);

        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Pooling = false,
            ForeignKeys = true,
        }.ToString();
        Initialize();
    }

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var busy = connection.CreateCommand();
        busy.CommandText = "PRAGMA busy_timeout = 5000;";
        busy.ExecuteNonQuery();
        return connection;
    }

    private void Initialize()
    {
        using var connection = Open();
        using (var wal = connection.CreateCommand())
        {
            wal.CommandText = "PRAGMA journal_mode = WAL;";
            wal.ExecuteNonQuery();
        }
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE IF NOT EXISTS characters (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                voice TEXT NOT NULL,
                style TEXT NULL
            );
            CREATE TABLE IF NOT EXISTS stories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                script TEXT NOT NULL,
                created_utc TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS segments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
                position INTEGER NOT NULL,
                speakers TEXT NOT NULL,
                text TEXT NOT NULL,
                status INTEGER NOT NULL DEFAULT 0,
                audio_path TEXT NULL,
                error TEXT NULL
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """;
        command.ExecuteNonQuery();

        // Additive migrations for databases created by older versions.
        AddColumnIfMissing(connection, "stories", "max_chars", "INTEGER NOT NULL DEFAULT 1500");
        AddColumnIfMissing(connection, "stories", "updated_utc", "TEXT NULL");
        AddColumnIfMissing(connection, "segments", "voice_sig", "TEXT NULL");

        // A crash or forced close can leave segments marked as "generating".
        using var recover = connection.CreateCommand();
        recover.CommandText = "UPDATE segments SET status = 0 WHERE status = 1";
        recover.ExecuteNonQuery();
    }

    private static void AddColumnIfMissing(SqliteConnection connection, string table, string column, string definition)
    {
        using var check = connection.CreateCommand();
        check.CommandText = $"SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = '{column}'";
        if ((long)check.ExecuteScalar()! > 0) return;
        using var alter = connection.CreateCommand();
        alter.CommandText = $"ALTER TABLE {table} ADD COLUMN {column} {definition}";
        alter.ExecuteNonQuery();
    }

    // ----- Settings -----

    public string? GetSetting(string key)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT value FROM settings WHERE key = $key";
        command.Parameters.AddWithValue("$key", key);
        return command.ExecuteScalar() as string;
    }

    public void SetSetting(string key, string value)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "INSERT INTO settings (key, value) VALUES ($key, $value) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
        command.Parameters.AddWithValue("$key", key);
        command.Parameters.AddWithValue("$value", value);
        command.ExecuteNonQuery();
    }

    // ----- Characters -----

    public IReadOnlyList<Character> GetCharacters()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, name, voice, style FROM characters ORDER BY name COLLATE NOCASE";
        using var reader = command.ExecuteReader();
        var list = new List<Character>();
        while (reader.Read())
        {
            list.Add(ReadCharacter(reader));
        }
        return list;
    }

    private static Character ReadCharacter(SqliteDataReader reader) => new()
    {
        Id = reader.GetInt32(0),
        Name = reader.GetString(1),
        Voice = reader.GetString(2),
        Style = reader.IsDBNull(3) ? null : reader.GetString(3),
    };

    public Character UpsertCharacter(string name, string voice, string? style)
    {
        using var connection = Open();
        using (var command = connection.CreateCommand())
        {
            command.CommandText = """
                INSERT INTO characters (name, voice, style) VALUES ($name, $voice, $style)
                ON CONFLICT(name) DO UPDATE SET voice = excluded.voice, style = excluded.style
                """;
            command.Parameters.AddWithValue("$name", name);
            command.Parameters.AddWithValue("$voice", voice);
            command.Parameters.AddWithValue("$style", (object?)style ?? DBNull.Value);
            command.ExecuteNonQuery();
        }
        using var select = connection.CreateCommand();
        select.CommandText = "SELECT id, name, voice, style FROM characters WHERE name = $name";
        select.Parameters.AddWithValue("$name", name);
        using var reader = select.ExecuteReader();
        reader.Read();
        return ReadCharacter(reader);
    }

    public void DeleteCharacter(int id)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM characters WHERE id = $id";
        command.Parameters.AddWithValue("$id", id);
        command.ExecuteNonQuery();
    }

    public void DeleteCharacter(string name)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM characters WHERE name = $name";
        command.Parameters.AddWithValue("$name", name);
        command.ExecuteNonQuery();
    }

    // ----- Stories & segments -----

    public long SaveStory(string title, string script, IReadOnlyList<SegmentGroup> groups, int maxChars = 1500)
    {
        using var connection = Open();
        using var transaction = connection.BeginTransaction();

        long storyId;
        using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = """
                INSERT INTO stories (title, script, created_utc, updated_utc, max_chars) VALUES ($title, $script, $created, $created, $max);
                SELECT last_insert_rowid();
                """;
            command.Parameters.AddWithValue("$title", title);
            command.Parameters.AddWithValue("$script", script);
            command.Parameters.AddWithValue("$created", DateTime.UtcNow.ToString("o"));
            command.Parameters.AddWithValue("$max", maxChars);
            storyId = (long)command.ExecuteScalar()!;
        }

        InsertSegments(connection, transaction, storyId, groups.Select(g => new SegmentSnapshot(g.ContentKey, SegmentStatus.Pending, null, null)).ToList(), groups);
        transaction.Commit();
        return storyId;
    }

    public void UpdateStory(long storyId, string title, string script, int maxChars)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "UPDATE stories SET title = $title, script = $script, max_chars = $max, updated_utc = $now WHERE id = $id";
        command.Parameters.AddWithValue("$title", title);
        command.Parameters.AddWithValue("$script", script);
        command.Parameters.AddWithValue("$max", maxChars);
        command.Parameters.AddWithValue("$now", DateTime.UtcNow.ToString("o"));
        command.Parameters.AddWithValue("$id", storyId);
        command.ExecuteNonQuery();
    }

    /// <summary>Replaces all segments of a story (used after the script was edited) and returns their new row ids in order.</summary>
    public IReadOnlyList<long> ReplaceSegments(long storyId, IReadOnlyList<SegmentGroup> groups, IReadOnlyList<SegmentSnapshot> states)
    {
        using var connection = Open();
        using var transaction = connection.BeginTransaction();
        using (var delete = connection.CreateCommand())
        {
            delete.Transaction = transaction;
            delete.CommandText = "DELETE FROM segments WHERE story_id = $id";
            delete.Parameters.AddWithValue("$id", storyId);
            delete.ExecuteNonQuery();
        }
        var ids = InsertSegments(connection, transaction, storyId, states, groups);
        transaction.Commit();
        return ids;
    }

    private static List<long> InsertSegments(
        SqliteConnection connection, SqliteTransaction transaction, long storyId,
        IReadOnlyList<SegmentSnapshot> states, IReadOnlyList<SegmentGroup> groups)
    {
        var ids = new List<long>();
        for (var i = 0; i < groups.Count; i++)
        {
            var group = groups[i];
            var state = i < states.Count ? states[i] : new SegmentSnapshot(group.ContentKey, SegmentStatus.Pending, null, null);
            using var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandText = """
                INSERT INTO segments (story_id, position, speakers, text, status, audio_path, error, voice_sig)
                VALUES ($story, $position, $speakers, $text, $status, $audio, $error, $sig);
                SELECT last_insert_rowid();
                """;
            command.Parameters.AddWithValue("$story", storyId);
            command.Parameters.AddWithValue("$position", group.Position);
            command.Parameters.AddWithValue("$speakers", string.Join("|", group.Speakers));
            command.Parameters.AddWithValue("$text", group.Text);
            command.Parameters.AddWithValue("$status", (int)state.Status);
            command.Parameters.AddWithValue("$audio", (object?)state.AudioPath ?? DBNull.Value);
            command.Parameters.AddWithValue("$error", (object?)state.Error ?? DBNull.Value);
            command.Parameters.AddWithValue("$sig", (object?)state.VoiceSig ?? DBNull.Value);
            ids.Add((long)command.ExecuteScalar()!);
        }
        return ids;
    }

    public IReadOnlyList<StoredStory> GetStories()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, title, script, created_utc, max_chars, updated_utc FROM stories ORDER BY COALESCE(updated_utc, created_utc) DESC, id DESC";
        using var reader = command.ExecuteReader();
        var list = new List<StoredStory>();
        while (reader.Read()) list.Add(ReadStory(reader));
        return list;
    }

    public StoredStory? GetStory(long id)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, title, script, created_utc, max_chars, updated_utc FROM stories WHERE id = $id";
        command.Parameters.AddWithValue("$id", id);
        using var reader = command.ExecuteReader();
        return reader.Read() ? ReadStory(reader) : null;
    }

    private static StoredStory ReadStory(SqliteDataReader reader) => new(
        reader.GetInt64(0),
        reader.GetString(1),
        reader.GetString(2),
        ParseDate(reader.GetString(3)),
        reader.IsDBNull(4) ? 1500 : reader.GetInt32(4),
        reader.IsDBNull(5) ? null : ParseDate(reader.GetString(5)));

    private static DateTime ParseDate(string value) =>
        DateTime.Parse(value, null, System.Globalization.DateTimeStyles.RoundtripKind);

    public IReadOnlyList<StoredSegment> GetSegments(long storyId)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, story_id, position, speakers, text, status, audio_path, error, voice_sig
            FROM segments WHERE story_id = $story ORDER BY position
            """;
        command.Parameters.AddWithValue("$story", storyId);
        using var reader = command.ExecuteReader();
        var list = new List<StoredSegment>();
        while (reader.Read())
        {
            list.Add(new StoredSegment(
                reader.GetInt64(0),
                reader.GetInt64(1),
                reader.GetInt32(2),
                reader.GetString(3),
                reader.GetString(4),
                (SegmentStatus)reader.GetInt32(5),
                reader.IsDBNull(6) ? null : reader.GetString(6),
                reader.IsDBNull(7) ? null : reader.GetString(7),
                reader.IsDBNull(8) ? null : reader.GetString(8)));
        }
        return list;
    }

    public void UpdateSegment(long segmentId, SegmentStatus status, string? audioPath, string? error, string? voiceSig = null)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "UPDATE segments SET status = $status, audio_path = $audio, error = $error, voice_sig = COALESCE($sig, voice_sig) WHERE id = $id";
        command.Parameters.AddWithValue("$status", (int)status);
        command.Parameters.AddWithValue("$audio", (object?)audioPath ?? DBNull.Value);
        command.Parameters.AddWithValue("$error", (object?)error ?? DBNull.Value);
        command.Parameters.AddWithValue("$sig", (object?)voiceSig ?? DBNull.Value);
        command.Parameters.AddWithValue("$id", segmentId);
        command.ExecuteNonQuery();
    }

    public void DeleteStory(long storyId)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM stories WHERE id = $id";
        command.Parameters.AddWithValue("$id", storyId);
        command.ExecuteNonQuery();
    }
}
