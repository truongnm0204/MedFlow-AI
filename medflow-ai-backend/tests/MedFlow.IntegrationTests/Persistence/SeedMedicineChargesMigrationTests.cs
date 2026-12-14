using Npgsql;

namespace MedFlow.IntegrationTests.Persistence;

public sealed class SeedMedicineChargesMigrationTests
{
    private static readonly string AdminConnectionString = ResolveAdminConnectionString();
    private static readonly string RepoRoot = ResolveRepoRoot();

    [Fact]
    public async Task Migration067_BackfillsDispensedSeedPrescriptions_Idempotently()
    {
        await using var tempDb = await TempPostgresDatabase.CreateAsync(AdminConnectionString);
        await ApplyMigrationsThrough066Async(tempDb.ConnectionString);

        var migration067 = await File.ReadAllTextAsync(
            Path.Combine(RepoRoot, "database", "migrations", "067_backfill_seed_prescription_medicine_charges.sql"));

        await ExecuteSqlAsync(tempDb.ConnectionString, migration067);
        await ExecuteSqlAsync(tempDb.ConnectionString, migration067); // idempotent re-run

        Assert.Equal(10L, await ScalarLongAsync(tempDb.ConnectionString,
            """
            SELECT COUNT(*)
            FROM visit_charges vc
            JOIN prescriptions p ON p.id = vc.prescription_id
            WHERE p.prescription_code LIKE 'RX-202610-00%'
              AND vc.charge_type = 'MEDICINE'
              AND vc.status = 'ACTIVE'
            """));

        Assert.Equal(10L, await ScalarLongAsync(tempDb.ConnectionString,
            """
            SELECT COUNT(*)
            FROM payment_allocations pa
            JOIN visit_charges vc ON vc.id = pa.visit_charge_id
            JOIN prescriptions p ON p.id = vc.prescription_id
            WHERE p.prescription_code LIKE 'RX-202610-00%'
              AND pa.status = 'PAID'
            """));
    }

    private static async Task ApplyMigrationsThrough066Async(string connectionString)
    {
        var migrationsDir = Path.Combine(RepoRoot, "database", "migrations");
        var files = Directory.GetFiles(migrationsDir, "*.sql")
            .OrderBy(Path.GetFileName, StringComparer.Ordinal)
            .Where(path =>
            {
                var name = Path.GetFileName(path);
                if (name.StartsWith("001_", StringComparison.Ordinal))
                {
                    return false;
                }

                return string.CompareOrdinal(name, "067_") < 0;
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
        await using var cmd = new NpgsqlCommand(sql, conn) { CommandTimeout = 120 };
        return (long)(await cmd.ExecuteScalarAsync())!;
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
            ?? "Host=localhost;Port=5432;Database=medflow_test;Username=postgres;Password=postgres";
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
            var dbName = $"medflow_m067_{Guid.NewGuid():N}"[..28];
            await using (var admin = new NpgsqlConnection(adminConnectionString))
            {
                await admin.OpenAsync();
                await using var create = new NpgsqlCommand($"CREATE DATABASE \"{dbName}\"", admin);
                await create.ExecuteNonQueryAsync();
            }

            var builder = new NpgsqlConnectionStringBuilder(adminConnectionString)
            {
                Database = dbName,
                Pooling = false,
            };
            return new TempPostgresDatabase(adminConnectionString, dbName, builder.ConnectionString);
        }

        public async ValueTask DisposeAsync()
        {
            NpgsqlConnection.ClearAllPools();
            await using var admin = new NpgsqlConnection(_adminConnectionString);
            await admin.OpenAsync();
            await using var drop = new NpgsqlCommand(
                $"DROP DATABASE IF EXISTS \"{DatabaseName}\" WITH (FORCE)", admin);
            await drop.ExecuteNonQueryAsync();
        }
    }
}
