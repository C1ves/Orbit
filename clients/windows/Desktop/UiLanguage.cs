using System.Globalization;
using System.IO;
using System.Windows;

namespace Orbit.Desktop;

internal static class UiLanguage
{
    internal static string SystemTag => CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh" ? "zh-CN" : "en";
    internal static string Preference { get; private set; } = "system";
    internal static string Tag => Preference == "system" ? SystemTag : Preference;
    internal static string Text(string chinese, string english) => Tag == "en" ? english : chinese;
    private static string file = "";

    internal static void Load(string directory)
    {
        file = Path.Combine(directory, "language.txt");
        if (File.Exists(file) && new FileInfo(file).Length <= 12)
        {
            var value = File.ReadAllText(file).Trim();
            if (value is "en" or "zh-CN") Preference = value;
        }
        UpdateResources();
    }

    internal static void Select(string value)
    {
        if (value == Preference || value is not ("en" or "zh-CN" or "system")) return;
        Preference = value;
        UpdateResources();
        try
        {
            File.WriteAllText(file + ".new", value);
            File.Move(file + ".new", file, true);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            MessageBox.Show(Text("无法保存语言设置。", "Could not save language preference."), "Orbit");
        }
    }

    private static void UpdateResources()
    {
        var r = Application.Current.Resources;
        r["FollowSystem"] = Text("跟随系统", "Follow system");
        r["ConnectTitle"] = Text("连接到团队的 Orbit 服务", "Connect to your Orbit server");
        r["ConnectHelp"] = Text("请核对团队提供的地址。首次登录需要联网，之后可离线打开已缓存的项目。",
            "Check the address with your team. Sign in online first. You can then open cached projects offline.");
        r["AddressLabel"] = Text("服务地址", "Server URL");
        r["Local"] = Text("使用本机服务", "Use local server");
        r["Connect"] = Text("连接", "Connect");
        r["Cancel"] = Text("取消", "Cancel");
        r["Install"] = Text("获取 WebView2", "Get WebView2");
        r["Retry"] = Text("重试", "Retry");
        r["More"] = Text("更多", "More");
        r["Back"] = Text("后退", "Back");
        r["Forward"] = Text("前进", "Forward");
        r["Reload"] = Text("刷新", "Reload");
        r["Download"] = Text("下载", "Downloads");
        r["Switch"] = Text("切换服务", "Switch server");
        r["Minimize"] = Text("最小化", "Minimize");
        r["Maximize"] = Text("最大化", "Maximize");
        r["Close"] = Text("关闭", "Close");
    }
}
