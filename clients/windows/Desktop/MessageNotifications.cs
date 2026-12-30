using System.Runtime.InteropServices;
using System.Windows;
using Microsoft.Web.WebView2.Core;

namespace Orbit.Desktop;

public partial class MainWindow
{
    private CoreWebView2? notificationBrowser;
    private CoreWebView2Notification? currentNotification;
    private NotificationArea? notificationArea;

    private async Task ListenForNotificationsAsync(CoreWebView2 browser)
    {
        try
        {
            browser.NotificationReceived += NotificationReceived;
            browser.ContentLoading += (_, _) =>
            {
                if (notificationBrowser == browser) FinishNotification(false);
            };
            // This read-only capability flag opens no bridge or native object.
            // A browser tab or an old runtime must not fall back to web popups.
            await browser.AddScriptToExecuteOnDocumentCreatedAsync(
                "if (window===top) Object.defineProperty(window,'__orbitShellNotifications',{value:true});");
            if (browser == core) notificationBrowser = browser;
        }
        catch (Exception ex) when (ex is NotImplementedException or COMException or InvalidOperationException)
        {
            // Keep the workspace usable with notifications disabled.
        }
    }

    private void NotificationReceived(object? sender, CoreWebView2NotificationReceivedEventArgs args)
    {
        // Always take ownership first, including suppressed or malformed requests.
        args.Handled = true;
        if (sender != notificationBrowser || core == null || !IsLocalPage(core.Source) ||
            !server.Owns(args.SenderOrigin) || IsActive || !IsEnabled || signingOut) return;
        var notice = args.Notification;
        if (notice.Tag != "orbit-messages" || notice.Title != "Orbit" ||
            notice.Body is not ("你有新消息" or "有人提到了你" or "New message" or "You were mentioned")) return;

        try
        {
            FinishNotification(false);
            notificationArea ??= new NotificationArea(this, profile.Background, FinishNotification);
            if (!notificationArea.Show(notice.Body is "有人提到了你" or "You were mentioned")) return;
            currentNotification = notice;
            notice.CloseRequested += CloseNotification;
            notice.ReportShown();
        }
        catch (Exception ex) when (ex is COMException or InvalidOperationException)
        {
            FinishNotification(false);
        }
    }

    private void CloseNotification(object? sender, object args)
    {
        if (sender == currentNotification) EndNotification(false, fromPage: true);
    }

    private void FinishNotification(bool clicked) => EndNotification(clicked, fromPage: false);

    private void EndNotification(bool clicked, bool fromPage)
    {
        notificationArea?.Clear();
        if (currentNotification is not { } notice) return;
        currentNotification = null;
        try
        {
            notice.CloseRequested -= CloseNotification;
            // WebView2 already processed a notification.close() from the page.
            if (fromPage) return;
            if (clicked && !signingOut && IsEnabled && core != null &&
                core == notificationBrowser && IsLocalPage(core.Source))
            {
                notice.ReportClicked();
                if (!profile.Background)
                {
                    if (WindowState == WindowState.Minimized) SystemCommands.RestoreWindow(this);
                    Activate();
                    view?.Focus();
                }
            }
            notice.ReportClosed();
        }
        catch (Exception ex) when (ex is COMException or InvalidOperationException)
        {
            // The document may be gone. No click should reach its replacement.
        }
    }
}
