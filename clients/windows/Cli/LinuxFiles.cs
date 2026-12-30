using Microsoft.Win32.SafeHandles;
using System.Runtime.InteropServices;

namespace Orbit.Cli;

// Linux x64. Keep operations relative to a pinned directory handle rather
// than resolving a previously checked path again. Never follow links.
internal sealed class LinuxFiles(SafeFileHandle directory) : PrivateFiles
{
    const int AtCwd = -100, EmptyPath = 0x1000, NoFollowStat = 0x100;
    const int WriteOnly = 1, Create = 0x40, Exclusive = 0x80, NonBlocking = 0x800;
    const int DirectoryFlag = 0x10000, NoFollow = 0x20000, CloseOnExec = 0x80000;
    const int SafeOpen = NoFollow | CloseOnExec;
    const int NotFound = 2, AlreadyExists = 17, Busy = 11;
    const uint FolderMode = 0x1c0, FileModeBits = 0x180; // 0700 / 0600
    const uint StatFields = 0x0f; // mode, type, owner, number of links

    // The Linux statx ABI has a fixed 256-byte layout across architectures.
    [StructLayout(LayoutKind.Explicit, Size = 256)]
    struct Stat
    {
        [FieldOffset(0)] internal uint Mask;
        [FieldOffset(16)] internal uint Links;
        [FieldOffset(20)] internal uint User;
        [FieldOffset(28)] internal ushort Mode;
    }

    [DllImport("libc")] static extern uint geteuid();
    [DllImport("libc", SetLastError = true)] static extern int openat(int dir, string name, int flags, uint mode);
    [DllImport("libc", SetLastError = true)] static extern int mkdirat(int dir, string name, uint mode);
    [DllImport("libc", SetLastError = true)] static extern int unlinkat(int dir, string name, int flags);
    [DllImport("libc", SetLastError = true)] static extern int renameat(int fromDir, string from, int toDir, string to);
    [DllImport("libc", SetLastError = true)] static extern int statx(int dir, string name, int flags, uint mask, out Stat stat);
    [DllImport("libc", SetLastError = true)] static extern int flock(int fd, int operation);
    [DllImport("libc")] static extern int fsync(int fd);

    static int Fd(SafeFileHandle handle) => handle.DangerousGetHandle().ToInt32();
    static SafeFileHandle Wrap(int fd) => fd < 0 ? throw Failure.Storage() : new((IntPtr)fd, true);
    static Stat Inspect(int fd)
    {
        if (statx(fd, "", EmptyPath, StatFields, out var stat) != 0 || (stat.Mask & StatFields) != StatFields)
            throw Failure.Storage();
        return stat;
    }

    static void CheckFile(Stat stat)
    {
        // Reject non-regular files, links, wider permissions and other owners.
        if ((stat.Mask & StatFields) != StatFields || stat.User != geteuid() ||
            stat.Links != 1 || stat.Mode != (0x8000 | FileModeBits)) throw Failure.Storage();
    }

    bool Exists()
    {
        if (statx(Fd(directory), Filename, NoFollowStat, StatFields, out var stat) == 0)
        {
            CheckFile(stat);
            return true;
        }
        if (Marshal.GetLastPInvokeError() == NotFound) return false;
        throw Failure.Storage();
    }

    internal static LinuxFiles? Acquire(string path, bool create, CancellationToken cancel)
    {
        if (RuntimeInformation.ProcessArchitecture != Architecture.X64) throw Failure.Storage();
        var names = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (names.Length == 0) throw Failure.Storage();
        var current = Wrap(openat(AtCwd, "/", SafeOpen | DirectoryFlag, 0));
        try
        {
            var uid = geteuid();
            for (var index = 0; index < names.Length; index++)
            {
                var parent = Fd(current);
                var name = names[index];
                var fd = openat(parent, name, SafeOpen | DirectoryFlag, 0);
                if (fd < 0 && Marshal.GetLastPInvokeError() == NotFound)
                {
                    if (!create) { current.Dispose(); return null; }
                    if (mkdirat(parent, name, FolderMode) != 0 && Marshal.GetLastPInvokeError() != AlreadyExists)
                        throw Failure.Storage();
                    fd = openat(parent, name, SafeOpen | DirectoryFlag, 0);
                }
                var next = Wrap(fd);
                current.Dispose();
                current = next;
                var stat = Inspect(fd);
                // A root-owned sticky parent such as /tmp is allowed. The
                // private leaf itself must belong to this user and be 0700.
                if (index == names.Length - 1)
                {
                    if (stat.User != uid || stat.Mode != (0x4000 | FolderMode)) throw Failure.Storage();
                }
                else if ((stat.User != uid && stat.User != 0) ||
                    ((stat.Mode & 0x12) != 0 && !(stat.User == 0 && (stat.Mode & 0x200) != 0)))
                    throw Failure.Storage();
            }

            // An advisory lock on this directory survives atomic replacement.
            var until = Environment.TickCount64 + 8000;
            while (flock(Fd(current), 2 | 4) != 0)
            {
                if (Marshal.GetLastPInvokeError() != Busy || Environment.TickCount64 >= until)
                    throw Failure.Storage();
                cancel.ThrowIfCancellationRequested();
                Thread.Sleep(40);
            }
            return new(current);
        }
        catch { current.Dispose(); throw; }
    }

    internal override byte[]? Read()
    {
        if (!Exists()) return null;
        using var file = Wrap(openat(Fd(directory), Filename, SafeOpen | NonBlocking, 0));
        CheckFile(Inspect(Fd(file)));
        using var input = new FileStream(file, FileAccess.Read);
        return ReadContents(input);
    }

    internal override void Write(byte[] data)
    {
        var dir = Fd(directory);
        var temp = ".orbit-" + Guid.NewGuid().ToString("N");
        using var file = Wrap(openat(dir, temp, SafeOpen | WriteOnly | Exclusive | Create, FileModeBits));
        try
        {
            CheckFile(Inspect(Fd(file)));
            using (var output = new FileStream(file, FileAccess.Write))
            {
                output.Write(data);
                output.Flush(true);
            }
            Exists();
            if (renameat(dir, temp, dir, Filename) != 0 || fsync(dir) != 0) throw Failure.Storage();
        }
        finally { unlinkat(dir, temp, 0); }
    }

    internal override void Delete()
    {
        var dir = Fd(directory);
        if (Exists() && (unlinkat(dir, Filename, 0) != 0 || fsync(dir) != 0)) throw Failure.Storage();
    }

    public override void Dispose() => directory.Dispose();
}
