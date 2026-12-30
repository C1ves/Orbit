using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;

namespace Orbit.Desktop;

// An unpackaged desktop build can show a Windows notification without
// installing a service, registering a COM activator or writing to HKCU.
internal sealed class NotificationArea : IDisposable
{
    private readonly HwndSource source;
    private readonly Action<bool> finish;
    private readonly bool headless;
    private readonly DispatcherTimer expiry = new() { Interval = TimeSpan.FromSeconds(30) };
    private nint largeIcon, smallIcon;
    private ushort sequence;
    private bool visible;

    // Shell callback for this WPF window only. Version 4 packs the icon ID
    // into HIWORD(lParam), and the event into LOWORD(lParam).
    private const int Callback = 0x8000 + 0x356;
    private const int Select = 0x400, KeySelect = 0x401,
        BalloonHide = 0x403, BalloonTimeout = 0x404, BalloonClick = 0x405;
    private const uint Add = 0, Modify = 1, Delete = 2, SetVersion = 4;
    private const uint Message = 1, Icon = 2, Tip = 4, Info = 0x10, RealTime = 0x40, ShowTip = 0x80;
    private const uint UserIcon = 4, NoSound = 0x10, LargeIcon = 0x20, RespectQuietTime = 0x80;
    private const int AcceptsNotifications = 5;

    internal NotificationArea(Window window, bool headless, Action<bool> finish)
    {
        source = HwndSource.FromHwnd(new WindowInteropHelper(window).Handle);
        this.finish = finish;
        this.headless = headless;
        source.AddHook(CallbackMessage);
        expiry.Tick += (_, _) => finish(false);
    }

    private IconData Item => new()
    {
        Size = (uint)Marshal.SizeOf<IconData>(), Window = source.Handle, Id = sequence,
    };

    internal bool Show(bool mention)
    {
        Clear();
        if (++sequence == 0) ++sequence;
        // --background is the isolated test host. Exercise the same callback
        // and cleanup path without registering any real notification icon.
        if (headless)
        {
            visible = true;
            expiry.Start();
            return true;
        }
        if (SHQueryUserNotificationState(out int state) != 0 || state != AcceptsNotifications)
            return false;
        if (smallIcon == 0 && largeIcon == 0 && Environment.ProcessPath is { } path)
            _ = ExtractIconExW(path, 0, out largeIcon, out smallIcon, 1);
        if (smallIcon == 0 || largeIcon == 0) return false;

        var data = Item;
        data.Flags = Message | Icon | Tip | ShowTip;
        data.CallbackMessage = Callback;
        data.Tip = "Orbit";
        data.Icon = smallIcon;
        if (!Shell_NotifyIconW(Add, ref data)) return false;
        visible = true;
        data.Version = 4;
        var configured = Shell_NotifyIconW(SetVersion, ref data);
        // Discard a banner that Shell cannot display immediately. Keep the
        // two texts fixed, independent of all user and server input.
        data.Flags = Info | RealTime;
        data.InformationFlags = UserIcon | LargeIcon | NoSound | RespectQuietTime;
        data.BalloonIcon = largeIcon;
        data.Title = "Orbit";
        data.Text = mention ? UiLanguage.Text("有人提到了你", "You were mentioned") : UiLanguage.Text("你有新消息", "New message");
        if (!configured || !Shell_NotifyIconW(Modify, ref data))
        {
            Clear();
            return false;
        }
        // Explorer restarts or Focus Assist may suppress the closing callback.
        expiry.Start();
        return true;
    }

    private nint CallbackMessage(nint hwnd, int message, nint wParam, nint lParam, ref bool handled)
    {
        if (message != Callback) return 0;
        handled = true;
        var id = (ushort)(lParam >> 16);
        var code = (ushort)lParam;
        if (!visible || id != sequence ||
            code is not (Select or KeySelect or BalloonClick or BalloonHide or BalloonTimeout)) return 0;
        source.Dispatcher.InvokeAsync(() =>
        {
            // A delayed click cannot activate a replacement or another service.
            if (visible && sequence == id) finish(code is Select or KeySelect or BalloonClick);
        });
        return 0;
    }

    internal void Clear()
    {
        expiry.Stop();
        if (!visible) return;
        visible = false;
        if (headless) return;
        var data = Item;
        _ = Shell_NotifyIconW(Delete, ref data);
    }

    public void Dispose()
    {
        Clear();
        if (!source.IsDisposed) source.RemoveHook(CallbackMessage);
        if (smallIcon != 0) _ = DestroyIcon(smallIcon);
        if (largeIcon != 0) _ = DestroyIcon(largeIcon);
        smallIcon = largeIcon = 0;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct IconData
    {
        public uint Size;
        public nint Window;
        public uint Id, Flags, CallbackMessage;
        public nint Icon;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string? Tip;
        public uint State, StateMask;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string? Text;
        public uint Version;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string? Title;
        public uint InformationFlags;
        public Guid Guid;
        public nint BalloonIcon;
    }

    [DllImport("shell32.dll", ExactSpelling = true)]
    private static extern int SHQueryUserNotificationState(out int state);

    [DllImport("shell32.dll", ExactSpelling = true)]
    private static extern bool Shell_NotifyIconW(uint message, ref IconData data);

    [DllImport("shell32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern uint ExtractIconExW(string file, int index, out nint large, out nint small, uint count);

    [DllImport("user32.dll", ExactSpelling = true)]
    private static extern bool DestroyIcon(nint icon);
}
