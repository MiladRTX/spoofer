using System.Threading;
using System.Windows;

namespace Spoof;

/// <summary>
/// Tray-resident app: owns the tray icon and the main window. Closing the window hides
/// it to the tray; Quit from the tray menu exits.
/// </summary>
public partial class App : Application
{
    const string InstanceName = @"Local\Spoof.Panel.SingleInstance";
    Mutex? _instance;
    Tray.TrayIcon? _tray;
    MainWindow? _window;
    internal bool Quitting { get; private set; }

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        DispatcherUnhandledException += (_, args) =>
        {
            args.Handled = true;
            _window?.AppendLog("error: " + args.Exception.Message);
        };

        _instance = new Mutex(initiallyOwned: true, InstanceName, out bool owns);
        if (!owns)
        {
            // Already running: bring the existing window up by asking the first instance.
            if (EventWaitHandle.TryOpenExisting(@"Local\Spoof.Panel.Open", out var signal))
            {
                signal.Set();
                signal.Dispose();
            }
            Shutdown();
            return;
        }

        _window = new MainWindow();
        MainWindow = _window;
        _window.Closed += (_, _) =>
        {
            // Closing the window exits the app (and removes the tray icon).
            Quitting = true;
            _tray?.Dispose();
            _tray = null;
            Shutdown();
        };
        _window.Show();

        _tray = new Tray.TrayIcon();
        _tray.OpenRequested += ShowWindow;
        _tray.NewIdentityRequested += () => { ShowWindow(); _window.NewIdentity(); };
        _tray.OpenFolderRequested += () => Data.Store.OpenProfilesFolder();
        _tray.ExitRequested += ExitApp;

        // Second launch while running: bring the window to front.
        _ = Task.Run(() =>
        {
            try
            {
                using var wait = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\Spoof.Panel.Open");
                while (wait.WaitOne())
                    Dispatcher.Invoke(ShowWindow);
            }
            catch { }
        });
    }

    void ShowWindow()
    {
        if (_window is null) return;
        if (!_window.IsVisible) _window.Show();
        if (_window.WindowState == WindowState.Minimized) _window.WindowState = WindowState.Normal;
        _window.Activate();
    }

    internal void ExitApp()
    {
        Quitting = true;
        _tray?.Dispose();
        _tray = null;
        _window?.Close();
        Shutdown();
    }
}
