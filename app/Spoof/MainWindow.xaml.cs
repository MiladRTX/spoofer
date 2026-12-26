using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using Spoof.Data;
using Spoof.Interop;

namespace Spoof;

public partial class MainWindow : Window, INotifyPropertyChanged
{
    public event PropertyChangedEventHandler? PropertyChanged;

    Visibility _detailsVisibility = Visibility.Collapsed;
    public Visibility DetailsVisibility
    {
        get => _detailsVisibility;
        set
        {
            if (_detailsVisibility == value) return;
            _detailsVisibility = value;
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(DetailsVisibility)));
        }
    }

    readonly ObservableCollection<string> _logs = new();
    readonly DispatcherTimer _tick = new() { Interval = TimeSpan.FromSeconds(2) };
    readonly DispatcherTimer _extTick = new() { Interval = TimeSpan.FromSeconds(3) };
    bool _extBusy;
    string _lastSig = "";

    public MainWindow()
    {
        InitializeComponent();
        DataContext = this;
        LogList.ItemsSource = _logs;

        SourceInitialized += (_, _) =>
        {
            if (TryFindResource("Spoof.Background") is SolidColorBrush bg) TitleBar.Match(this, bg.Color);
        };

        Loaded += (_, _) =>
        {
            Opacity = 0;
            BeginAnimation(OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(170))
            {
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
            });
            ShowPage(ProfilesPage);
            Refresh();
        };

        Store.LogLine += line => Dispatcher.Invoke(() => AppendLog(line));
        Store.Changed += () => Dispatcher.Invoke(Refresh);

        _tick.Tick += (_, _) => Refresh();
        _tick.Start();

        _extTick.Tick += async (_, _) =>
        {
            if (_extBusy) return;
            _extBusy = true;
            try { await Task.Run(Store.RefreshExternal); } finally { _extBusy = false; }
        };
        _extTick.Start();

        Closing += (_, e) =>
        {
            if (Application.Current is App app && !app.Quitting)
            {
                e.Cancel = true;
                Hide();
            }
        };
    }

    public void AppendLog(string line)
    {
        _logs.Add(line);
        while (_logs.Count > 400) _logs.RemoveAt(0);
        if (ActivityPage.Visibility == Visibility.Visible) LogScroll.ScrollToEnd();
    }

    void Refresh()
    {
        var list = Store.LoadProfiles();
        var sig = string.Join("|", list.Select(p => $"{p.Name}:{p.Running}:{p.Fjs}:{p.Cf}:{p.Did}:{p.ScoreText}:{p.Device}:{p.Created}"));
        if (sig == _lastSig) return;
        _lastSig = sig;
        ProfileList.ItemsSource = list;
        EmptyHint.Visibility = list.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    void ShowPage(FrameworkElement page)
    {
        foreach (var p in new FrameworkElement[] { ProfilesPage, ActivityPage })
            p.Visibility = ReferenceEquals(p, page) ? Visibility.Visible : Visibility.Collapsed;
        page.BeginAnimation(OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(140)));
        if (ReferenceEquals(page, ActivityPage)) LogScroll.ScrollToEnd();
    }

    void OnPageChecked(object sender, RoutedEventArgs e)
    {
        if (ProfilesPage is null) return;
        if (sender is RadioButton { Tag: FrameworkElement page }) ShowPage(page);
    }

    void OnToggleDetails(object sender, RoutedEventArgs e)
    {
        bool show = DetailsVisibility != Visibility.Visible;
        DetailsVisibility = show ? Visibility.Visible : Visibility.Collapsed;
        DetailsBtn.Content = show ? "Hide details" : "Show details";
    }

    internal void NewIdentity() => Store.StartNew();

    void OnNewIdentity(object sender, RoutedEventArgs e) => NewIdentity();

    void OnValidate(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: ProfileVm vm } && !vm.Running) Store.StartValidate(vm.Name);
    }

    void OnToggleOpen(object sender, RoutedEventArgs e)
    {
        if (sender is not FrameworkElement { Tag: ProfileVm vm }) return;
        if (vm.Running) Store.KillProfile(vm.Name);
        else Store.StartLaunch(vm.Name);
    }

    void OnDelete(object sender, RoutedEventArgs e)
    {
        if (sender is not FrameworkElement { Tag: ProfileVm vm }) return;
        if (MessageBox.Show(this, $"Delete {vm.Title} and its data?", "Spoof", MessageBoxButton.YesNo, MessageBoxImage.Question) != MessageBoxResult.Yes) return;
        Task.Run(() => Store.DeleteProfile(vm.Name));
    }

    void OnDeleteAll(object sender, RoutedEventArgs e)
    {
        var profiles = Store.LoadProfiles();
        if (profiles.Count == 0) return;
        if (MessageBox.Show(this, $"Delete ALL {profiles.Count} profiles and their data? This cannot be undone.", "Spoof", MessageBoxButton.YesNo, MessageBoxImage.Warning) != MessageBoxResult.Yes) return;
        Task.Run(Store.DeleteAll);
    }

    void OnClearLog(object sender, RoutedEventArgs e) => _logs.Clear();

    void OnOpenFolder(object sender, RoutedEventArgs e) => Store.OpenProfilesFolder();
}
