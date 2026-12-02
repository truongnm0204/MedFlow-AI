using MedFlow.Infrastructure.Storage;
using Microsoft.Extensions.Configuration;

namespace MedFlow.UnitTests.Diagnostic;

public sealed class LocalDiagnosticResultFileStorageTests
{
    [Fact]
    public async Task SaveOpenDelete_RoundTrips_AndRejectsPathTraversal()
    {
        var root = Path.Combine(Path.GetTempPath(), $"medflow-storage-unit-{Guid.NewGuid():N}");
        Directory.CreateDirectory(root);
        try
        {
            var configuration = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Storage:DiagnosticResults"] = root,
                })
                .Build();
            var storage = new LocalDiagnosticResultFileStorage(configuration);
            var bytes = "%PDF-1.7 test"u8.ToArray();

            await using var input = new MemoryStream(bytes);
            var key = await storage.SaveAsync(hospitalId: 1, orderId: 2, extension: ".pdf", content: input);

            Assert.StartsWith("1/2/", key, StringComparison.Ordinal);
            Assert.True(await storage.ExistsAsync(key));
            Assert.True(File.Exists(Path.Combine(root, key.Replace('/', Path.DirectorySeparatorChar))));

            await using (var read = await storage.OpenReadAsync(key))
            {
                using var copy = new MemoryStream();
                await read.CopyToAsync(copy);
                Assert.Equal(bytes, copy.ToArray());
            }

            await Assert.ThrowsAsync<InvalidOperationException>(() => storage.OpenReadAsync("../escape.pdf"));
            await Assert.ThrowsAsync<InvalidOperationException>(() => storage.ExistsAsync("/absolute.pdf"));

            await storage.DeleteAsync(key);
            Assert.False(await storage.ExistsAsync(key));
        }
        finally
        {
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }
}
