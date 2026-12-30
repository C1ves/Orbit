using System.Net.Http.Headers;
using System.Text;
using System.Text.RegularExpressions;

namespace Orbit.Cli;

internal static class LocalFiles
{
    internal static string ReadText(string path)
    {
        if (path == "-" && !Console.IsInputRedirected)
            throw Failure.Usage("Pipe UTF-8 text or provide --input PATH.");
        using var input = path == "-" ? Console.OpenStandardInput() : File.OpenRead(path);
        using var reader = new StreamReader(input, new UTF8Encoding(true, true), detectEncodingFromByteOrderMarks: false);
        var buffer = new char[200001];
        var count = reader.ReadBlock(buffer);
        if (count == buffer.Length) throw Failure.Usage("Text exceeds 200000 characters.");
        var text = new string(buffer, 0, count);
        if (Program.Credential.IsMatch(text)) throw Failure.Usage("Input contains agent credentials. Nothing was sent.");
        return text;
    }

    internal static HttpContent Upload(string path, long? maxFileBytes)
    {
        var name = Path.GetFileName(path);
        if (name.Length == 0 || name != name.Trim() || name.EndsWith('.') || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
            throw Failure.Usage("Check the file path. Avoid outer spaces and trailing dots.");
        var input = File.OpenRead(path);
        try
        {
            // Older servers do not advertise their project limit in /me.
            if (input.Length > (maxFileBytes ?? 512L * 1024 * 1024))
                throw new Failure(9, new("TOO_LARGE", "File exceeds the project file size limit.", 413));
            var part = new StreamContent(input);
            part.Headers.ContentType = new("application/octet-stream");
            // filename* preserves the UTF-8 basename without disclosing its local directory.
            part.Headers.ContentDisposition = new("form-data") { Name = "file", FileNameStar = name };
            return new MultipartFormDataContent { part };
        }
        catch
        {
            input.Dispose();
            throw;
        }
    }

    static bool SafeName(string name)
    {
        if (name.Length is < 1 or > 180 || name != name.Trim() || name.EndsWith('.') ||
            name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || Path.GetFileName(name) != name ||
            Regex.IsMatch(name, @"[\x00-\x1f\x7f/\\:*?""<>|\u202a-\u202e\u2066-\u2069]") ||
            Program.Credential.IsMatch(name)) return false;

        // Win32 treats device names as special even before a suffix or with spaces before the dot.
        var stem = name.Split('.', 2)[0].TrimEnd();
        return !Regex.IsMatch(stem, @"\A(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }

    internal static async Task<object> Save(HttpContent content, Download download, int version,
        CancellationToken cancel)
    {
        var file = content.Headers.ContentDisposition;
        if (file?.DispositionType != "attachment" || file.FileNameStar is not { } name ||
            content.Headers.ContentType?.MediaType != "application/octet-stream" ||
            content.Headers.ContentLength is not long bytes || bytes < 0)
            throw Failure.Protocol();
        if (!SafeName(name))
            throw new Failure(7, new("UNSAFE_NAME", "Cannot save under this name. Rename the file in the project."));

        var directory = Directory.CreateDirectory(download.Directory).FullName;
        var target = Path.Combine(directory, name);
        var temporary = Path.Combine(directory, $".orbit-{Guid.NewGuid():N}.part");
        bool Exists() => File.Exists(target) || Directory.Exists(target);
        var duplicate = new Failure(6, new("FILE_EXISTS", "Name in use. Choose another --dir."));
        if (Exists()) throw duplicate;

        // Do not expose partial contents or replace a file created by another process during this download.
        var output = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, true);
        try
        {
            await using (output)
            {
                await content.CopyToAsync(output, cancel);
                if (output.Position != bytes) throw Failure.Protocol();
            }
            cancel.ThrowIfCancellationRequested();
            File.Move(temporary, target, overwrite: false);
        }
        catch (IOException) when (Exists())
        {
            throw duplicate;
        }
        finally
        {
            File.Delete(temporary);
        }
        return new { download.Id, versionId = version, name, path = target, bytes };
    }
}
