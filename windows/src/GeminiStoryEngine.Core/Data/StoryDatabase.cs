using Microsoft.Data.Sqlite;

namespace GeminiStoryEngine.Core.Data;

public sealed record StoredStory(long Id, string Title, string Script, DateTime CreatedUtc);

public sealed record StoredSegment(
    long Id,
    long StoryId,
    int Position,
    string Speakers,
    string Text,
    SegmentStatus Status,
    string? AudioPath,
    string? Error);

/// <summary>SQLite persistence for the character/voice library, stories and generated segments.</summary>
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
        return connection;
    }

    private void Initialize()
    {
        using var connection = Open();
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
            """;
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
            list.Add(new Character
            {
                Id = reader.GetInt32(0),
                Name = reader.GetString(1),
                Voice = reader.GetString(2),
                Style = reader.IsDBNull(3) ? null : reader.GetString(3),
            });
        }
        return list;
    }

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
        return new Character
        {
            Id = reader.GetInt32(0),
            Name = reader.GetString(1),
            Voice = reader.GetString(2),
            Style = reader.IsDBNull(3) ? null : reader.GetString(3),
        };
    }

    public void DeleteCharacter(int id)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM characters WHERE id = $id";
        command.Parameters.AddWithValue("$id", id);
        command.ExecuteNonQuery();
    }

    // ----- Stories & segments -----

    public long SaveStory(string title, string script, IReadOnlyList<SegmentGroup> groups)
    {
        using var connection = Open();
        using var transaction = connection.BeginTransaction();

        long storyId;
        using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = """
                INSERT INTO stories (title, script, created_utc) VALUES ($title, $script, $created);
                SELECT last_insert_rowid();
                """;
            command.Parameters.AddWithValue("$title", title);
            command.Parameters.AddWithValue("$script", script);
            command.Parameters.AddWithValue("$created", DateTime.UtcNow.ToString("o"));
            storyId = (long)command.ExecuteScalar()!;
        }

        foreach (var group in groups)
        {
            using var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandText = """
                INSERT INTO segments (story_id, position, speakers, text, status)
                VALUES ($story, $position, $speakers, $text, 0)
                """;
            command.Parameters.AddWithValue("$story", storyId);
            command.Parameters.AddWithValue("$position", group.Position);
            command.Parameters.AddWithValue("$speakers", string.Join("|", group.Speakers));
            command.Parameters.AddWithValue("$text", group.Text);
            command.ExecuteNonQuery();
        }

        transaction.Commit();
        return storyId;
    }

    public IReadOnlyList<StoredStory> GetStories()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, title, script, created_utc FROM stories ORDER BY id DESC";
        using var reader = command.ExecuteReader();
        var list = new List<StoredStory>();
        while (reader.Read())
        {
            list.Add(new StoredStory(
                reader.GetInt64(0),
                reader.GetString(1),
                reader.GetString(2),
                DateTime.Parse(reader.GetString(3), null, System.Globalization.DateTimeStyles.RoundtripKind)));
        }
        return list;
    }

    public IReadOnlyList<StoredSegment> GetSegments(long storyId)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, story_id, position, speakers, text, status, audio_path, error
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
                reader.IsDBNull(7) ? null : reader.GetString(7)));
        }
        return list;
    }

    public void UpdateSegment(long segmentId, SegmentStatus status, string? audioPath, string? error)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "UPDATE segments SET status = $status, audio_path = $audio, error = $error WHERE id = $id";
        command.Parameters.AddWithValue("$status", (int)status);
        command.Parameters.AddWithValue("$audio", (object?)audioPath ?? DBNull.Value);
        command.Parameters.AddWithValue("$error", (object?)error ?? DBNull.Value);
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
