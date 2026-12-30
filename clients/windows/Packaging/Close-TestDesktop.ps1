# An off-screen WPF test window has an owner and therefore MainWindowHandle == 0.
# By default deliver WM_CLOSE so the normal beforeunload and shutdown logic run.
# A notification test can instead simulate the Shell v4 click for one transient
# icon in an off-screen host. It must not bring up an actual desktop banner.
param(
  [Parameter(Mandatory)] [int] $ProcessId,
  [Parameter(Mandatory)] [string] $Executable,
  [ValidateRange(0,65535)] [int] $ClickNotification = 0,
  [switch] $NoWait,
  [switch] $CheckFrame
)
$ErrorActionPreference = 'Stop'
$process = Get-Process -Id $ProcessId
if ($process.ProcessName -ne 'Orbit.Desktop' -or
    $process.Path -ne (Resolve-Path -LiteralPath $Executable).Path) {
  throw 'Unexpected test process.'
}
if (-not ('OrbitTestWindow' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class OrbitTestWindow {
  private delegate bool Callback(IntPtr hwnd, IntPtr state);
  [DllImport("user32")] private static extern bool EnumThreadWindows(uint thread, Callback cb, IntPtr state);
  [DllImport("user32", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder title, int length);
  [DllImport("user32")] private static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] private struct Rect {
    public int Left, Top, Right, Bottom;
  }
  [DllImport("user32")] private static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32")] private static extern int GetWindowRgn(IntPtr hwnd, IntPtr region);
  [DllImport("gdi32")] private static extern IntPtr CreateRectRgn(int x, int y, int right, int bottom);
  [DllImport("gdi32")] private static extern bool DeleteObject(IntPtr handle);
  [DllImport("dwmapi")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);
  public static bool FrameChecked;
  public static void Send(uint thread, int id, bool checkFrame) {
    EnumThreadWindows(thread, (hwnd, state) => {
      var title = new StringBuilder(32);
      GetWindowText(hwnd, title, title.Capacity);
      if (title.ToString() != "Orbit") return true;
      Rect box;
      if (checkFrame) {
        // A custom region clips the web view but leaves a rectangular backdrop.
        // On systems that support DWMWA_WINDOW_CORNER_PREFERENCE, DWM must own both.
        if (!GetWindowRect(hwnd, out box) || box.Right >= -10000 || box.Bottom >= -10000) return true;
        int preference;
        IntPtr region = CreateRectRgn(0, 0, 0, 0);
        try {
          FrameChecked = DwmGetWindowAttribute(hwnd, 33, out preference, sizeof(int)) < 0 ||
            (preference == 2 && region != IntPtr.Zero && GetWindowRgn(hwnd, region) == 0);
        } finally { DeleteObject(region); }
        return false;
      }
      if (id == 0) PostMessage(hwnd, 0x0010, IntPtr.Zero, IntPtr.Zero);
      else if (GetWindowRect(hwnd, out box) && box.Right < -10000 && box.Bottom < -10000)
        PostMessage(hwnd, 0x8356, IntPtr.Zero, new IntPtr((id << 16) | 0x405));
      return true;
    }, IntPtr.Zero);
  }
}
'@
}
foreach ($thread in $process.Threads) { [OrbitTestWindow]::Send($thread.Id, $ClickNotification, $CheckFrame.IsPresent) }
if ($CheckFrame) {
  if (-not [OrbitTestWindow]::FrameChecked) { throw 'Unexpected desktop frame or backdrop.' }
  return
}
if ($ClickNotification -eq 0 -and -not $NoWait -and -not $process.WaitForExit(10000)) {
  throw 'The desktop window did not close.'
}
