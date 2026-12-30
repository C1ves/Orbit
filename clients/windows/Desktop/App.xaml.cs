using System.IO;
using System.Windows;

namespace Orbit.Desktop;

public partial class App : Application
{
    private EventWaitHandle? activate;
    private RegisteredWaitHandle? waiter;
    private FileStream? profileLock;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        try
        {
            var profile = DesktopProfile.Parse(e.Args);
            Directory.CreateDirectory(profile.Root);
            var id = Server.Fingerprint(profile.Root.ToUpperInvariant());
            activate = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\Orbit.Desktop." + id,
                out var first);
            if (!first)
            {
                // A second launch can focus the first, never change its service or open a URL.
                activate.Set();
                Shutdown();
                return;
            }

            profileLock = File.Open(Path.Combine(profile.Root, "desktop.lock"),
                FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            waiter = ThreadPool.RegisterWaitForSingleObject(activate,
                (_, _) => Dispatcher.InvokeAsync(BringForward), null, Timeout.Infinite, false);

            UiLanguage.Load(profile.Root);
            var server = profile.Selected;
            if (server == null)
            {
                var picker = new ServerDialog(profile.Suggested);
                if (picker.ShowDialog() != true)
                {
                    Shutdown();
                    return;
                }
                server = picker.Selection!;
                profile.Remember(server);
            }

            MainWindow = new MainWindow(profile, server);
            ShutdownMode = ShutdownMode.OnMainWindowClose;
            MainWindow.Show();
        }
        catch (Exception ex)
        {
            if (!e.Args.Contains("--background"))
                MessageBox.Show(ex is ArgumentException ? ex.Message :
                    UiLanguage.Text("无法打开桌面配置。请确认目录可写，并关闭其他会话中正在使用该目录的 Orbit。", "Cannot open desktop settings. Check write permissions and close other Orbit sessions using this folder."),
                    "Orbit", MessageBoxButton.OK, MessageBoxImage.Warning);
            Shutdown(2);
        }
    }

    private void BringForward()
    {
        var window = Windows.OfType<Window>().LastOrDefault(w => w.IsVisible);
        if (window == null || !window.ShowActivated) return;
        if (window.WindowState == WindowState.Minimized) window.WindowState = WindowState.Normal;
        window.Activate();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        waiter?.Unregister(null);
        profileLock?.Dispose();
        activate?.Dispose();
        base.OnExit(e);
    }
}
