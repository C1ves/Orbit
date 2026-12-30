using System.IO;
using Microsoft.Web.WebView2.Core;

namespace Orbit.Desktop;

public partial class MainWindow
{
    private void Configure(CoreWebView2 instance)
    {
        var settings = instance.Settings;
        settings.AreHostObjectsAllowed = false;
        settings.IsWebMessageEnabled = false;
        settings.AreDevToolsEnabled = false;
        settings.AreDefaultContextMenusEnabled = false;
        settings.AreBrowserAcceleratorKeysEnabled = false;
        settings.IsStatusBarEnabled = false;
        settings.IsBuiltInErrorPageEnabled = false;
        settings.IsGeneralAutofillEnabled = false;
        settings.IsPasswordAutosaveEnabled = false;

        instance.BasicAuthenticationRequested += (_, e) => e.Cancel = true;
        instance.FrameNavigationStarting += (_, e) => e.Cancel = true;
        instance.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
        instance.PermissionRequested += (_, e) =>
        {
            if (e.PermissionKind == CoreWebView2PermissionKind.Notifications &&
                instance == notificationBrowser && server.Owns(e.Uri) && IsLocalPage(instance.Source))
            {
                // Never store an origin-wide grant. The local app separately
                // restores the opt-in for the signed-in account.
                e.SavesInProfile = false;
                e.State = CoreWebView2PermissionState.Allow;
                return;
            }
            e.State = server.Owns(e.Uri) && e.PermissionKind == CoreWebView2PermissionKind.PersistentStorage
                ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
        };
        instance.ServerCertificateErrorDetected += (_, e) =>
        {
            e.Action = CoreWebView2ServerCertificateErrorAction.Cancel;
            Notice.Text = UiLanguage.Text("服务证书不受信任，连接已停止。请联系管理员。", "Server certificate not trusted. Connection stopped. Contact an admin.");
        };
        instance.DownloadStarting += (_, e) =>
        {
            // Leave the filename (including UTF-8 Content-Disposition), conflict
            // handling and the download UI to WebView2. Never execute a download.
            var url = e.DownloadOperation.Uri;
            if (!IsLocalPage(instance.Source) ||
                !(url.StartsWith(server.Origin + "/api/", StringComparison.Ordinal) ||
                  url.StartsWith("blob:" + server.Origin + "/", StringComparison.Ordinal)))
                e.Cancel = true;
        };
        instance.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (e.IsUserInitiated && IsLocalPage(instance.Source)) OpenExternal(e.Uri);
        };
        instance.HistoryChanged += (_, _) =>
        {
            Back.IsEnabled = instance.CanGoBack;
            Forward.IsEnabled = instance.CanGoForward;
        };
        instance.NavigationStarting += (_, e) =>
        {
            if (e.Uri == leaving?.Target) return;
            if (IsLocalPage(e.Uri) && !e.IsRedirected) return;
            e.Cancel = true;
            if (!IsLocalPage(instance.Source) || e.IsRedirected) return;
            if (e.Uri == server.Origin + "/__orbit/signout" &&
                e.NavigationKind == CoreWebView2NavigationKind.NewDocument)
            {
                if (!signingOut) _ = SignOutAsync(instance);
            }
            else if (e.IsUserInitiated && !server.Owns(e.Uri)) OpenExternal(e.Uri);
        };
        instance.NavigationCompleted += (_, e) =>
        {
            if (instance != core) return;
            if (e.IsSuccess && leaving is { } next && instance.Source == next.Target)
            {
                Dispatcher.InvokeAsync(() =>
                {
                    if (instance != core || leaving != next) return;
                    ReleaseView();
                    next.Continue();
                });
                return;
            }
            if (e.IsSuccess && IsLocalPage(instance.Source)) Ready();
        };
        instance.ProcessFailed += (_, e) =>
        {
            if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.BrowserProcessExited
                or CoreWebView2ProcessFailedKind.RenderProcessExited)
                Dispatcher.InvokeAsync(() =>
                {
                    if (instance == core) Fail(UiLanguage.Text("工作区进程意外退出。请重试以重新打开本地项目。", "The workspace closed unexpectedly. Retry to reopen local projects."));
                });
        };
    }

    private bool IsLocalPage(string url) => server.Owns(url) &&
        Uri.TryCreate(url, UriKind.Absolute, out var target) && LocalWeb.IsPage(target.AbsolutePath);

    // The only special navigation is a fixed, same-origin sign-out. No message
    // bridge, arbitrary paths, arguments or reads of the session cookie.
    private string SignOutMarker => Path.Combine(profile.For(server), "signout.pending");

    private async Task SignOutAsync(CoreWebView2 instance)
    {
        signingOut = true;
        FinishNotification(false);
        try
        {
            File.WriteAllText(SignOutMarker, "");
            await CompleteSignOutAsync(instance);
            if (core == instance) instance.Navigate(server.Origin + "/login");
        }
        catch (Exception)
        {
            if (core == instance) Fail(UiLanguage.Text("未能清除当前服务的登录状态。请检查本机磁盘并重试退出。", "Cannot clear this session. Check local storage and sign out again."));
        }
        finally { signingOut = false; }
    }

    private async Task CompleteSignOutAsync(CoreWebView2 instance)
    {
        var pending = SignOutMarker;
        if (!File.Exists(pending)) return;
        // If the process was killed mid-logout this runs before the next page load.
        await instance.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.Cookies);
        File.Delete(pending);
    }
}
