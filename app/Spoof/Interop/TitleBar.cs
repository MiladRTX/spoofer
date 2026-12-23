using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;

namespace Spoof.Interop;

/// <summary>Matches a window's system title bar to the app's palette (dark, same colour as the page).</summary>
internal static class TitleBar
{
    const uint DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    const uint DWMWA_CAPTION_COLOR = 35; // Windows 11; Windows 10 ignores it and keeps the system colour

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, uint attr, ref int value, int size);

    public static void Match(Window window, Color background)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == 0) return;
        int dark = 1;
        DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
        int colorRef = background.R | (background.G << 8) | (background.B << 16); // COLORREF is 0x00BBGGRR
        DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, ref colorRef, sizeof(int));
    }
}
