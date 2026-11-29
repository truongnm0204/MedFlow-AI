using Npgsql;

namespace MedFlow.IntegrationTests.Persistence;

public sealed class G6DoctorLeaveVisitPurposeMigrationTests
{
    private static readonly string AdminConnectionString = ResolveAdminConnectionString();
    private static readonly string RepoRoot = ResolveRepoRoot();

    [Fact]
    public async Task Migration043_FreshDatabase_IsIdempotent_AndMapsStatuses()
    {
        await using var tempDb = await TempPostgresDatabase.CreateAsync(AdminConnectionString);
        await ApplyMigrationsThrough042Async(tempDb.ConnectionString);

        // Pre-existing legacy diagnostic priority must be normalized by 043.
        await ExecuteSqlAsync(tempDb.ConnectionString,
            "UPDATE diagnostic_orders SET priority = 'EMERGENCY' WHERE id = 1;");

        var migration043 = await File.ReadAllTextAsync(
            Path.Combine(RepoRoot, "database", "migrations", "043_doctor_leave_visit_purpose_status_mapping.sql"));
        await ExecuteSqlAsync(tempDb.ConnectionString, migration043);
        await ExecuteSqlAsync(tempDb.ConnectionString, migration043); // idempotent re-run

        Assert.Equal(1L, await ScalarLongAsync(tempDb.ConnectionString,
            "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'visits' AND column_name = 'visit_purpose'"));
        Assert.Equal(1L, await ScalarLongAsync(tempDb.ConnectionString,
            "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'visits' AND column_name = 'follow_up_of_visit_id'"));
        Assert.Equal(1L, await ScalarLongAsync(tempDb.ConnectionString,
            "SELECT COUNT(*) FROM pg_indexes WHERE tablename = 'visits' AND indexname = 'ix_visits_follow_up_of_visit'"));
        Assert.Equal("STAT", await ScalarStringAsync(tempDb.ConnectionString,
            "SELECT priority FROM diagnostic_orders WHERE id = 1"));

        var invalidPurpose = await Assert.ThrowsAsync<PostgresException>(() =>
            ExecuteSqlAsync(tempDb.ConnectionString,
                "INSERT INTO visits (visit_purpose) VALUES ('EMERGENCY');"));
        Assert.Equal("23514", invalidPurpose.SqlState);
        Assert.Equal("chk_visits_visit_purpose", invalidPurpose.ConstraintName);

        await ExecuteSqlAsync(tempDb.ConnectionString,
            "INSERT INTO visits (visit_purpose, status) VALUES ('FOLLOW_UP', 'CHECKED_IN');");
        Assert.Equal(1L, await ScalarLongAsync(tempDb.ConnectionString,
            "SELECT COUNT(*) FROM visits WHERE visit_purpose = 'FOLLOW_UP'"));

        var invalidDiagnosticPriority = await Assert.ThrowsAsync<PostgresException>(() =>
            ExecuteSqlAsync(tempDb.ConnectionString,
                "UPDATE diagnostic_orders SET priority = 'EMERGENCY' WHERE id = 1;"));
        Assert.Equal("23514", invalidDiagnosticPriority.SqlState);
        Assert.Equal("chk_diagnostic_orders_priority", invalidDiagnosticPriority.ConstraintName);
    }

    private static async Task ApplyMigrationsThrough042Async(string connectionString)
    {
        var migrationsDir = Path.Combine(RepoRoot, "database", "migrations");
        var files = Directory.GetFiles(migrationsDir, "*.sql")
            .OrderBy(Path.GetFileName, StringComparer.Ordinal)
            .Where(path =>
            {
                var name = Path.GetFileName(path);
                if (name.StartsWith("001_", StringComparison.Ordinal))
                    return false;
                return string.CompareOrdinal(name, "043_") < 0;
            })
            .ToList();

        foreach (var file in files)
        {
            await ExecuteSqlAsync(connectionString, await File.ReadAllTextAsync(file));
        }
    }

    private static async Task<long> ScalarLongAsync(string connectionString, string sql)
    {
        await using var conn = new NpgsqlConnection(connectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        return (long)(await cmd.ExecuteScalarAsync())!;
    }

    private static async Task<string> ScalarStringAsync(string connectionString, string sql)
    {
        await using var conn = new NpgsqlConnection(connectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        return (string)(await cmd.ExecuteScalarAsync())!;
    }

    private static async Task ExecuteSqlAsync(string connectionString, string sql)
    {
        await using var conn = new NpgsqlConnection(connectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn) { CommandTimeout = 120 };
        await cmd.ExecuteNonQueryAsync();
    }

    private static string ResolveAdminConnectionString()
    {
        var baseConn = Environment.GetEnvironmentVariable("MEDFLOW_TEST_DB")
            ?? Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection")
            ?? "Host=localhost;Port=5433;Database=medflow_test;Username=postgres;Password=medflow_dev";
        var builder = new NpgsqlConnectionStringBuilder(baseConn)
        {
            Database = "postgres",
            Pooling = false,
        };
        return builder.ConnectionString;
    }

    private static string ResolveRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "database", "migrations")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName
            ?? throw new DirectoryNotFoundException("Could not locate repository root containing database/migrations.");
    }

    private sealed class TempPostgresDatabase : IAsyncDisposable
    {
        private readonly string _adminConnectionString;
        public string DatabaseName { get; }
        public string ConnectionString { get; }

        private TempPostgresDatabase(string adminConnectionString, string databaseName, string connectionString)
        {
            _adminConnectionString = adminConnectionString;
            DatabaseName = databaseName;
            ConnectionString = connectionString;
        }

        public static async Task<TempPostgresDatabase> CreateAsync(string adminConnectionString)
        {
            var dbName = $"medflow_g6878_{Guid.NewGuid():N}"[..30];
            await using (var admin = new NpgsqlConnection(adminConnectionString))
            {
                await admin.OpenAsync();
                await using var cmd = new NpgsqlCommand($"CREATE DATABASE \"{dbName}\"", admin);
                await cmd.ExecuteNonQueryAsync();
            }

            var targetBuilder = new NpgsqlConnectionStringBuilder(adminConnectionString)
            {
                Database = dbName,
                Pooling = false,
            };
            return new TempPostgresDatabase(adminConnectionString, dbName, targetBuilder.ConnectionString);
        }

        public async ValueTask DisposeAsync()
        {
            NpgsqlConnection.ClearAllPools();
            await using var admin = new NpgsqlConnection(_adminConnectionString);
            await admin.OpenAsync();
            await using (var terminate = new NpgsqlCommand(
                $"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{DatabaseName}' AND pid <> pg_backend_pid();",
                admin))
            {
                await terminate.ExecuteNonQueryAsync();
            }

            await using var drop = new NpgsqlCommand($"DROP DATABASE IF EXISTS \"{DatabaseName}\"", admin);
            await drop.ExecuteNonQueryAsync();
        }
    }
}
