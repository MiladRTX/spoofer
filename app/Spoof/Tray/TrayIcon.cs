using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Interop;
using Forms = System.Windows.Forms;

namespace Spoof.Tray;

/// <summary>Notification-area icon: left-click opens the panel, right-click opens the menu.</summary>
internal sealed class TrayIcon : IDisposable
{
    [DllImport("user32.dll")]
    static extern bool SetForegroundWindow(IntPtr hWnd);

    readonly Forms.NotifyIcon _icon;
    ContextMenu? _menu;

    public TrayIcon()
    {
        _icon = new Forms.NotifyIcon { Icon = MakeIcon(), Text = "Spoof", Visible = true };
        _icon.MouseUp += (_, e) =>
        {
            if (e.Button == Forms.MouseButtons.Left) OpenRequested?.Invoke();
            else if (e.Button == Forms.MouseButtons.Right) ShowMenu();
        };
    }

    public event Action? OpenRequested;
    public event Action? NewIdentityRequested;
    public event Action? OpenFolderRequested;
    public event Action? ExitRequested;

    /// <summary>Built fresh each time it opens so it picks up the current palette.</summary>
    ContextMenu BuildMenu()
    {
        var menu = new ContextMenu { Placement = PlacementMode.MousePoint };
        menu.SetResourceReference(FrameworkElement.StyleProperty, "Spoof.Menu");
        AddItem(menu, "Open panel", () => OpenRequested?.Invoke());
        AddItem(menu, "New identity", () => NewIdentityRequested?.Invoke());
        AddSeparator(menu);
        AddItem(menu, "Open profiles folder", () => OpenFolderRequested?.Invoke());
        AddSeparator(menu);
        AddItem(menu, "Quit Spoof", () => ExitRequested?.Invoke());
        return menu;
    }

    static MenuItem AddItem(ContextMenu menu, string header, Action onClick)
    {
        var item = new MenuItem { Header = header };
        item.SetResourceReference(FrameworkElement.StyleProperty, "Spoof.MenuItem");
        item.Click += (_, _) => onClick();
        menu.Items.Add(item);
        return item;
    }

    static void AddSeparator(ContextMenu menu)
    {
        var separator = new Separator();
        separator.SetResourceReference(FrameworkElement.StyleProperty, "Spoof.MenuSeparator");
        menu.Items.Add(separator);
    }

    void ShowMenu()
    {
        if (_menu is { IsOpen: true }) return;
        _menu = BuildMenu();
        _menu.IsOpen = true;
        // Without a foreground window the menu never sees the outside click that should close it.
        if (PresentationSource.FromVisual(_menu) is HwndSource source) SetForegroundWindow(source.Handle);
    }

    static Icon MakeIcon()
    {
        using var bmp = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using var path = RoundedRect(new RectangleF(2, 2, 28, 28), 8);
            using var bg = new SolidBrush(Color.FromArgb(24, 24, 27));
            g.FillPath(bg, path);
            using var dot = new SolidBrush(Color.FromArgb(74, 222, 128));
            g.FillEllipse(dot, 10, 10, 12, 12);
        }
        return Icon.FromHandle(bmp.GetHicon());
    }

    static GraphicsPath RoundedRect(RectangleF r, float radius)
    {
        var p = new GraphicsPath();
        float d = radius * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    public void Dispose()
    {
        if (_menu is not null) _menu.IsOpen = false;
        _icon.Visible = false;
        _icon.Icon?.Dispose();
        _icon.Dispose();
    }
}
