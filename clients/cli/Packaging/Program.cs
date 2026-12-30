using System.Formats.Tar;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using System.Xml.Linq;

// Build both package formats from an explicit allowlist. In particular, preserve
// the Linux executable bit even on a Windows build host with no Unix tools.
if (args is not [string root, string stage, string rid, string version, string output] ||
    rid is not ("win-x64" or "linux-x64")) throw new ArgumentException("Expected root, stage, RID, version and output.");
var windows = rid == "win-x64";
var executable = windows ? "orbit.exe" : "orbit";
var files = new Dictionary<string, string>
{
    ["LICENSE"] = Path.Combine(root, "LICENSE"),
    ["THIRD_PARTY_NOTICES.md"] = Path.Combine(root, "THIRD_PARTY_NOTICES.md"),
    ["THIRD_PARTY_NOTICES.en.md"] = Path.Combine(root, "THIRD_PARTY_NOTICES.en.md"),
    ["bin/" + executable] = Path.Combine(stage, "publish", executable),
    ["docs/CLI.md"] = Path.Combine(root, "docs", "CLI.md"),
    ["docs/CLI.en.md"] = Path.Combine(root, "docs", "CLI.en.md"),
    ["docs/AGENT.md"] = Path.Combine(root, "docs", "AGENT.md"),
    ["docs/AGENT.en.md"] = Path.Combine(root, "docs", "AGENT.en.md"),
};

// Derive license text and version from the actual NuGet restore for this RID.
var assetsFile = Path.Combine(stage, "artifacts", "obj", "Orbit.Cli", "project.assets.json");
using var restore = JsonDocument.Parse(File.ReadAllBytes(assetsFile));
var assets = restore.RootElement;
string Locate(string name) => assets.GetProperty("packageFolders").EnumerateObject()
    .Select(property => Path.Combine(property.Name, name)).First(Directory.Exists);
var dependencies = assets.GetProperty("project").GetProperty("frameworks").EnumerateObject()
    .Single().Value.GetProperty("downloadDependencies");
var runtime = "Microsoft.NETCore.App.Runtime." + rid;
var pack = dependencies.EnumerateArray().Single(item => item.GetProperty("name").GetString() == runtime);
var release = pack.GetProperty("version").GetString()!.TrimStart('[').Split(',')[0];
var package = Locate(Path.Combine(runtime.ToLowerInvariant(), release));
var license = Path.Combine(package, "LICENSE.TXT");
files["licenses/DotNet-LICENSE.txt"] = license;
files["licenses/DotNet-THIRD-PARTY-NOTICES.txt"] = Path.Combine(package, "THIRD-PARTY-NOTICES.TXT");

var protectedData = assets.GetProperty("libraries").EnumerateObject().Single(
    property => property.Name.StartsWith("System.Security.Cryptography.ProtectedData/", StringComparison.Ordinal));
var directory = Locate(protectedData.Value.GetProperty("path").GetString()!);
var nuspec = XDocument.Load(Path.Combine(directory, "system.security.cryptography.protecteddata.nuspec"));
string Metadata(string key) => nuspec.Descendants().Single(item => item.Name.LocalName == key).Value;
if (Metadata("license") != "MIT") throw new InvalidDataException("Review the ProtectedData package license.");
var notice = Path.Combine(stage, "ProtectedData.txt");
File.WriteAllText(notice, string.Join("\n\n", protectedData.Name, Metadata("copyright"),
    File.ReadAllText(license), File.ReadAllText(Path.Combine(directory, "THIRD-PARTY-NOTICES.TXT"))));
files["licenses/ProtectedData.txt"] = notice;

var filename = $"Orbit-{version}-cli-{rid}" + (windows ? ".zip" : ".tar.gz");
Directory.CreateDirectory(output);
var destination = Path.Combine(output, filename);
var temporary = destination + "." + Guid.NewGuid().ToString("N") + ".tmp";
try
{
    using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write))
    {
        if (windows)
        {
            using var zip = new ZipArchive(stream, ZipArchiveMode.Create);
            foreach (var (name, path) in files)
            {
                var entry = zip.CreateEntry(name, CompressionLevel.Optimal);
                entry.LastWriteTime = new DateTimeOffset(1980, 1, 1, 0, 0, 0, TimeSpan.Zero);
                using var target = entry.Open();
                using var input = File.OpenRead(path);
                input.CopyTo(target);
            }
        }
        else
        {
            using var gzip = new GZipStream(stream, CompressionLevel.Optimal);
            using var tar = new TarWriter(gzip, TarEntryFormat.Ustar);
            foreach (var (name, path) in files)
            {
                using var input = File.OpenRead(path);
                tar.WriteEntry(new UstarTarEntry(TarEntryType.RegularFile, name)
                {
                    DataStream = input,
                    ModificationTime = DateTimeOffset.UnixEpoch,
                    Mode = (UnixFileMode)(name == "bin/orbit" ? 0x1ed : 0x1a4), // 0755 / 0644
                });
            }
        }
    }

    string digest;
    using (var content = File.OpenRead(temporary)) digest = Convert.ToHexStringLower(SHA256.HashData(content));
    File.WriteAllText(temporary + ".sha256", digest + "  " + filename + "\n");
    File.Move(temporary, destination, true);
    File.Move(temporary + ".sha256", destination + ".sha256", true);
    Console.WriteLine($"Package  {destination}");
    Console.WriteLine($"SHA256   {digest}");
}
finally
{
    File.Delete(temporary);
    File.Delete(temporary + ".sha256");
}
