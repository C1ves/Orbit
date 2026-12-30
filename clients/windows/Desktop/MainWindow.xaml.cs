using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Shell;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Orbit.Desktop;

public partial class MainWindow : Window
{
    private readonly DesktopProfile profile;
    private Server server;
    private LocalWeb? local;
    private WebView2CompositionControl? view;
    private CoreWebView2? core;
    private sealed record Departure(string Target, Action Continue);
    private Departure? leaving;
    private bool signingOut;

    internal MainWindow(DesktopProfile profile, Server server)
    {
        InitializeComponent();
        Resources["CaptionInk"] = Foreground;
        this.profile = profile;
        this.server = server;
        StateChanged += (_, _) => UpdateCaption();
        Width = Math.Min(Width, SystemParameters.WorkArea.Width);
        Height = Math.Min(Height, SystemParameters.WorkArea.Height);
        if (profile.Background)
        {
            WindowStartupLocation = WindowStartupLocation.Manual;
            Left = Top = -30000;
            ShowActivated = ShowInTaskbar = false;
        }
        Loaded += async (_, _) => await StartAsync();
        Closed += (_, _) =>
        {
            ReleaseView();
            notificationArea?.Dispose();
        };
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000)) return;

        // A WPF window region clips the web view but can leave the system
        // backdrop square. Let DWM round both layers together on Windows 11.
        const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        const int DWMWCP_ROUND = 2;
        int preference = DWMWCP_ROUND;
        if (DwmSetWindowAttribute(new WindowInteropHelper(this).Handle,
                DWMWA_WINDOW_CORNER_PREFERENCE, ref preference, sizeof(int)) >= 0)
            WindowChrome.GetWindowChrome(this).GlassFrameThickness = new Thickness(1);
    }

    [DllImport("dwmapi.dll", ExactSpelling = true)]
    private static extern int DwmSetWindowAttribute(nint window, int attribute, ref int value, int size);

    private void UpdateCaption()
    {
        var maximized = WindowState == WindowState.Maximized;
        MaximizeButton.Content = maximized ? "\uE923" : "\uE922";
        var label = maximized ? UiLanguage.Text("还原", "Restore") : UiLanguage.Text("最大化", "Maximize");
        MaximizeButton.ToolTip = label;
        AutomationProperties.SetName(MaximizeButton, label);
        Switch.ToolTip = server.Origin + UiLanguage.Text("  ·  切换服务  Ctrl + ,", "  ·  Switch server  Ctrl + ,");
    }

    private async Task StartAsync()
    {
        Title = "Orbit";
        Notice.Text = "";
        Heading.Text = UiLanguage.Text("正在打开 Orbit", "Opening Orbit");
        Details.Text = UiLanguage.Text("正在读取本机的工作区…", "Loading your local workspace…");
        ServiceLabel.Text = server.Origin;
        UpdateCaption();
        Switch.IsEnabled = Reload.IsEnabled = Download.IsEnabled = false;
        Back.IsEnabled = Forward.IsEnabled = false;
        Status.Visibility = Visibility.Visible;
        Recovery.Visibility = Runtime.Visibility = Visibility.Collapsed;
        var browser = new WebView2CompositionControl { Visibility = Visibility.Hidden };
        browser.PreviewMouseLeftButtonDown += CaptionPressed;
        view = browser;
        Viewport.Children.Add(browser);
        try
        {
            local ??= await Task.Run(() => new LocalWeb());
            if (view != browser) return;
            var path = Path.Combine(profile.For(server), "Browser");
            Directory.CreateDirectory(path);
            var environment = await CoreWebView2Environment.CreateAsync(null, path,
                new CoreWebView2EnvironmentOptions { ExclusiveUserDataFolderAccess = true, Language = UiLanguage.Tag });
            if (view != browser) return;
            if (!Path.TrimEndingDirectorySeparator(environment.UserDataFolder)
                .Equals(path, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException(UiLanguage.Text("WebView2 配置目录不一致。", "WebView2 profile folder mismatch."));

            await browser.EnsureCoreWebView2Async(environment);
            if (view != browser) return;
            var instance = browser.CoreWebView2;
            await CompleteSignOutAsync(instance);
            if (view != browser) return;
            local.Attach(instance, server, UpdateCaption, dark =>
            {
                if (instance != core) return;
#pragma warning disable WPF0001 // Window theme follows the local Orbit preference.
                Application.Current.ThemeMode = dark ? ThemeMode.Dark : ThemeMode.Light;
#pragma warning restore WPF0001
                Resources["CaptionInk"] = SystemParameters.HighContrast ? SystemColors.WindowTextBrush :
                    Resources[dark ? "DarkCaption" : "LightCaption"];
            });
            Configure(instance);
            core = instance;
            await ListenForNotificationsAsync(instance);
            if (view != browser || leaving != null) return;
            instance.Navigate(server.Origin + "/");
        }
        catch (Exception error)
        {
            if (view != browser) return;
            if (error is WebView2RuntimeNotFoundException)
            {
                Runtime.Visibility = Visibility.Visible;
                Fail(UiLanguage.Text("请安装 Microsoft Edge WebView2 运行时，安装完成后重试。", "Install the Microsoft Edge WebView2 runtime and retry."));
            }
            else if (error is FileNotFoundException or InvalidDataException or DirectoryNotFoundException)
            {
                Fail(UiLanguage.Text("请完整解压桌面包，确保 web 目录与 Orbit.Desktop.exe 在一起。", "Extract the whole package. Keep the web folder next to Orbit.Desktop.exe."));
            }
            else
            {
                Fail(UiLanguage.Text($"请检查本机目录读写权限和 WebView2 运行时，再重试或切换服务。错误码 {error.HResult:X8}", $"Check folder permissions and WebView2. Retry or switch servers. Error {error.HResult:X8}"));
            }
        }
    }

    private void ReleaseView()
    {
        FinishNotification(false);
        notificationBrowser = null;
        core = null;
        var old = view;
        view = null;
        Viewport.Children.Clear();
        if (old != null)
        {
            old.PreviewMouseLeftButtonDown -= CaptionPressed;
            old.Dispose();
        }
        leaving = null;
    }

    private void Fail(string message)
    {
        ReleaseView();
        Heading.Text = UiLanguage.Text("无法打开工作区", "Cannot open workspace");
        Details.Text = message;
        Status.Visibility = Recovery.Visibility = Visibility.Visible;
        Back.IsEnabled = Forward.IsEnabled = Reload.IsEnabled = Download.IsEnabled = false;
        Switch.IsEnabled = true;
        if (profile.Background) Application.Current.Shutdown(3);
    }

    private void Ready()
    {
        Status.Visibility = Visibility.Collapsed;
        if (view == null) return;
        view.Visibility = Visibility.Visible;
        Switch.IsEnabled = Reload.IsEnabled = Download.IsEnabled = true;
        if (!profile.Background) view.Focus();
    }

    // Navigating before disposal lets the editor's normal beforeunload guard run.
    // A cancelled navigation leaves the existing profile and its page intact.
    private void Leave(Action continuation)
    {
        if (signingOut) return;
        if (core == null)
        {
            continuation();
            return;
        }
        // Cancelling beforeunload can suppress NavigationCompleted altogether.
        // A fresh target permits another attempt without honoring a stale one.
        leaving = new Departure($"about:blank#orbit-{Guid.NewGuid():N}", continuation);
        core.Navigate(leaving.Target);
    }

    private void BeforeClose(object? sender, CancelEventArgs e)
    {
        if (core == null) return;
        e.Cancel = true;
        Leave(Close);
    }

    private void PickServer()
    {
        if (!Switch.IsEnabled || signingOut) return;
        var picker = new ServerDialog(server, this);
        if (picker.ShowDialog() != true || picker.Selection == null || picker.Selection == server) return;
        SwitchTo(picker.Selection);
    }

    private void SwitchTo(Server selected)
    {
        Leave(async () =>
        {
            try
            {
                profile.Remember(selected);
                server = selected;
                await StartAsync();
            }
            catch (Exception)
            {
                Fail(UiLanguage.Text("无法记住新地址，请检查配置目录的写入权限。", "Cannot save server URL. Check folder permissions."));
            }
        });
    }

    private void OpenExternal(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            uri.Scheme is not ("http" or "https") || string.IsNullOrEmpty(uri.Host) ||
            uri.UserInfo.Length != 0) return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (Win32Exception) { Notice.Text = UiLanguage.Text("无法打开链接，请先设置系统默认浏览器。", "Cannot open link. Set a default browser."); }
    }

    private void Shortcut(object sender, KeyEventArgs e)
    {
        var key = e.Key == Key.System ? e.SystemKey : e.Key;
        Action? action = (Keyboard.Modifiers, key) switch
        {
            (ModifierKeys.Control, Key.OemComma) => PickServer,
            (ModifierKeys.Alt, Key.Left) => () => core?.GoBack(),
            (ModifierKeys.Alt, Key.Right) => () => core?.GoForward(),
            (ModifierKeys.None, Key.F5) or (ModifierKeys.Control, Key.R) => () => core?.Reload(),
            (ModifierKeys.Control, Key.J) => () => core?.OpenDefaultDownloadDialog(),
            _ => null
        };
        if (action == null) return;
        e.Handled = true;
        if (!e.IsRepeat) Dispatcher.InvokeAsync(action);
    }

    // WindowChrome owns the top strip even before the page loads. Extend dragging
    // into the empty space between controls, without covering navigation buttons.
    private async void CaptionPressed(object sender, MouseButtonEventArgs e)
    {
        if (view is not { } browser || core is not { } instance || !IsLocalPage(instance.Source)) return;
        var point = e.GetPosition(browser);
        if (point.Y >= 64) return;
        var twice = e.ClickCount == 2;
        var x = (int)(point.X / browser.ZoomFactor);
        var y = (int)(point.Y / browser.ZoomFactor);
        try
        {
            var drag = await instance.ExecuteScriptAsync(
                $"document.elementFromPoint({x},{y})?.matches('.auth-mast, .home-band, .home-links, .team-bar, .shell, .admin')");
            if (drag != "true" || view != browser) return;
            if (twice) ToggleMaximize();
            else if (Mouse.LeftButton == MouseButtonState.Pressed) DragMove();
        }
        catch (Exception error) when (error is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            // The browser or mouse capture can disappear during the hit test.
        }
    }

    private void ShowMenu(object sender, RoutedEventArgs e)
    {
        var menu = More.ContextMenu!;
        menu.PlacementTarget = More;
        menu.Placement = PlacementMode.Bottom;
        menu.IsOpen = true;
    }

    private void Minimize(object sender, RoutedEventArgs e) => SystemCommands.MinimizeWindow(this);
    private void ToggleMaximize(object sender, RoutedEventArgs e) => ToggleMaximize();
    private void ToggleMaximize()
    {
        if (WindowState == WindowState.Maximized) SystemCommands.RestoreWindow(this);
        else SystemCommands.MaximizeWindow(this);
    }
    private void CloseWindow(object sender, RoutedEventArgs e) => Close();
    private void ChooseService(object sender, RoutedEventArgs e) => PickServer();
    private void GoBack(object sender, RoutedEventArgs e) => core?.GoBack();
    private void GoForward(object sender, RoutedEventArgs e) => core?.GoForward();
    private void Refresh(object sender, RoutedEventArgs e) => core?.Reload();
    private void Downloads(object sender, RoutedEventArgs e) => core?.OpenDefaultDownloadDialog();
    private async void Retry(object sender, RoutedEventArgs e) => await StartAsync();
    private void GetRuntime(object sender, RoutedEventArgs e) =>
        OpenExternal("https://developer.microsoft.com/microsoft-edge/webview2/");
}
