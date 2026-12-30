using System.Windows;

namespace Orbit.Desktop;

public partial class ServerDialog : Window
{
    internal Server? Selection { get; private set; }

    internal ServerDialog(Server? server, Window? owner = null)
    {
        InitializeComponent();
        LanguagePicker.SelectedValue = UiLanguage.Preference;
        LanguagePicker.SelectionChanged += (_, _) =>
        {
            if (LanguagePicker.SelectedValue is string value) UiLanguage.Select(value);
            ValidateAddress();
        };
        if (owner != null)
        {
            // In a running workspace the language picker lives in Display settings.
            LanguagePicker.Visibility = Visibility.Collapsed;
            Owner = owner;
            WindowStartupLocation = WindowStartupLocation.CenterOwner;
            ShowInTaskbar = false;
            Heading.Text = UiLanguage.Text("切换 Orbit 服务", "Switch Orbit server");
            Description.Text = UiLanguage.Text("每个服务独立保存登录状态和缓存。切换后，原服务的待同步修改会保留在本机，切回后继续。", "Each server keeps its own sign-in and cache. Pending edits remain here and resume when you switch back.");
            Open.Content = UiLanguage.Text("切换", "Switch");
        }
        Address.Text = server?.Origin ?? "";
        ValidateAddress();
        Loaded += (_, _) => { Address.Focus(); Address.SelectAll(); };
    }

    private void CheckAddress(object sender, RoutedEventArgs e) => ValidateAddress();

    private void ValidateAddress()
    {
        if (Open == null) return;
        Selection = Server.Parse(Address.Text);
        Open.IsEnabled = Selection != null;
        Hint.Text = string.IsNullOrWhiteSpace(Address.Text) ? UiLanguage.Text("例如 https://orbit.example.org。使用本机部署时，点击下方的「使用本机服务」。", "Example: https://orbit.example.org. For local deployments choose “Use local server”.")
            : Selection == null ? Server.Hint
            : Selection.Origin.StartsWith("http:") ? UiLanguage.Text("仅连接本机服务。请确认本机 Orbit 已启动。", "Local connection only. Make sure Orbit is running on this computer.")
            : UiLanguage.Text("可输入自托管服务地址，如 https://orbit.example.org。无需添加 /api。", "Enter a self-hosted address such as https://orbit.example.org without /api.");
        Hint.Opacity = Selection == null && Address.Text.Length != 0 ? 1 : 0.72;
    }

    private void UseLocal(object sender, RoutedEventArgs e)
    {
        Address.Text = "http://localhost:4380";
        Address.Focus();
    }

    private void Confirm(object sender, RoutedEventArgs e)
    {
        if (Selection != null) DialogResult = true;
    }
}
