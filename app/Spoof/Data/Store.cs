using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text.Json;
using System.Windows.Media;

namespace Spoof.Data;

/// <summary>One row in the identities list (plain binding object, rebuilt on refresh).</summary>
public sealed class ProfileVm
{
    public string Name { get; init; } = "";
    public string Title => Name.Length > 1 && Name[0] == 'p' && int.TryParse(Name.AsSpan(1), out var n) ? $"Profile {n}" : Name;
    public string Created { get; init; } = "";
    public string Device { get; init; } = "";
    public string Fjs { get; init; } = "—";
    public Brush FjsBrush { get; init; } = Store.DimBrush;
    public string Cf { get; init; } = "not checked";
    public Brush CfBrush { get; init; } = Store.AmberBrush;
    public string Did { get; init; } = "—";
    public string ScoreText { get; init; } = "—";
    public Brush ScoreFg { get; init; } = Store.DimBrush;
    public Brush ScoreBg { get; init; } = Store.ChipBrush;
    public string Status { get; init; } = "closed";
    public Brush StatusBrush { get; init; } = Store.DimBrush;
    public bool Running { get; init; }
    public bool Validating { get; init; }
    public string OpenLabel => Running ? "Close" : "Open";
    public bool CanOpen => !Validating;
    public bool CanValidate => !Running && !Validating;
    public bool CanDelete => !Running && !Validating;
}

/// <summary>
/// Talks to the Node scripts in <c>uber-spoof/src</c> and reads the profiles on disk.
/// </summary>
public static class Store
{
    public static readonly string Root = FindRoot();
    public static string ProfilesDir => Path.Combine(Root, "profiles");

    // Brushes used by the row template (frozen = cheap, thread safe).
    public static readonly Brush DimBrush = Frozen("#A1A1AA");
    public static readonly Brush TextBrush = Frozen("#FAFAFA");
    public static readonly Brush GreenBrush = Frozen("#4ADE80");
    public static readonly Brush AmberBrush = Frozen("#EAB55A");
    public static readonly Brush RedBrush = Frozen("#F87171");
    public static readonly Brush ChipBrush = Frozen("#27272A");
    public static readonly Brush GreenSoft = Frozen("#1F4ADE80");
    public static readonly Brush AmberSoft = Frozen("#1FEAB55A");
    public static readonly Brush RedSoft = Frozen("#26F87171");

    static readonly ConcurrentDictionary<string, Process> Running = new();
    static readonly ConcurrentDictionary<string, string> RunningKind = new();
    static HashSet<string> _external = new();
    static readonly object _extLock = new();

    /// <summary>Raised for every line a script prints.</summary>
    public static event Action<string>? LogLine;
    /// <summary>Raised when a process starts/stops or external windows change.</summary>
    public static event Action? Changed;

    static Brush Frozen(string hex)
    {
        var b = (SolidColorBrush)new BrushConverter().ConvertFromString(hex)!;
        b.Freeze();
        return b;
    }

    static string FindRoot()
    {
        // Developer / repo mode: run straight from the source tree.
        var dir = AppContext.BaseDirectory;
        for (int i = 0; i < 10 && dir is not null; i++)
        {
            if (File.Exists(Path.Combine(dir, "src", "launch.js"))) return dir;
            dir = Directory.GetParent(dir)?.FullName;
        }
        // Standalone exe: extract the bundled engine (src + playwright-core + node.exe).
        return ExtractEngine();
    }

    /// <summary>Extracts the engine payload embedded in the exe to %LOCALAPPDATA%\Spoof\engine on first run.</summary>
    static string ExtractEngine()
    {
        var target = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Spoof", "engine");
        var marker = Path.Combine(target, ".version");
        const string version = "1.0.0";
        bool ready = File.Exists(marker)
            && File.ReadAllText(marker).Trim() == version
            && File.Exists(Path.Combine(target, "src", "launch.js"));
        if (!ready)
        {
            Directory.CreateDirectory(target);
            using var res = Assembly.GetExecutingAssembly().GetManifestResourceStream("engine.zip");
            if (res is not null)
            {
                var tmp = Path.Combine(Path.GetTempPath(), "spoof-engine-" + Guid.NewGuid().ToString("N") + ".zip");
                using (var fs = File.Create(tmp)) res.CopyTo(fs);
                ZipFile.ExtractToDirectory(tmp, target, overwriteFiles: true);
                try { File.Delete(tmp); } catch { }
                File.WriteAllText(marker, version);
            }
        }
        return target;
    }

    /// <summary>Bundled node.exe when running standalone, otherwise node from PATH.</summary>
    public static string NodeExe => File.Exists(Path.Combine(Root, "node.exe")) ? Path.Combine(Root, "node.exe") : "node";

    public static string NextProfileName()
    {
        int max = 0;
        if (Directory.Exists(ProfilesDir))
        {
            foreach (var d in Directory.GetDirectories(ProfilesDir))
            {
                var n = Path.GetFileName(d);
                if (n.Length > 1 && n[0] == 'p' && int.TryParse(n.AsSpan(1), out int v) && v > max) max = v;
            }
        }
        return "p" + (max + 1).ToString(CultureInfo.InvariantCulture);
    }

    public static bool IsRunning(string name) =>
        Running.ContainsKey(name) || (_external.Contains(name));

    /// <summary>"validating" while the first-run check is still working, "open" for a browser window, else "closed".</summary>
    public static string StateOf(string name)
    {
        if (Running.ContainsKey(name) && RunningKind.TryGetValue(name, out var k) && k == "validate") return "validating";
        if (Running.ContainsKey(name) || IsExternal(name)) return "open";
        return "closed";
    }

    public static void StartValidate(string name) => Start(name, "validate.js", name);
    public static void StartLaunch(string name) => Start(name, "launch.js", name, "https://www.ubereats.com/dk/");
    public static string StartNew()
    {
        var name = NextProfileName();
        Log($"[{name}] created + validating");
        Start(name, "validate.js", name);
        return name;
    }

    /// <summary>Main window handle of the Chrome window opened for a profile (0 if none yet).</summary>
    public static IntPtr FindProfileWindow(string name)
    {
        try
        {
            var ps = "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -match 'profiles[\\\\/]" + name + "[\\\\/]userdata' } | ForEach-Object { $_.ProcessId }";
            var psi = new ProcessStartInfo
            {
                FileName = "powershell",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            psi.ArgumentList.Add("-NoProfile");
            psi.ArgumentList.Add("-Command");
            psi.ArgumentList.Add(ps);
            using var p = Process.Start(psi);
            if (p is null) return IntPtr.Zero;
            var output = p.StandardOutput.ReadToEnd();
            p.WaitForExit(4000);
            foreach (var line in output.Split('\n'))
            {
                if (!int.TryParse(line.Trim(), out int pid)) continue;
                try
                {
                    using var pr = Process.GetProcessById(pid);
                    if (pr.MainWindowHandle != IntPtr.Zero) return pr.MainWindowHandle;
                }
                catch { }
            }
        }
        catch { }
        return IntPtr.Zero;
    }

    static void Start(string name, string script, params string[] args)
    {
        if (Running.ContainsKey(name)) return;
        var psi = new ProcessStartInfo
        {
            FileName = NodeExe,
            WorkingDirectory = Root,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        psi.ArgumentList.Add(Path.Combine(Root, "src", script));
        foreach (var a in args) psi.ArgumentList.Add(a);
        psi.Environment["NO_COLOR"] = "1";

        var p = new Process { StartInfo = psi, EnableRaisingEvents = true };
        p.OutputDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) Log(Prefixed(name, e.Data)); };
        p.ErrorDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) Log(Prefixed(name, e.Data)); };
        p.Exited += (_, _) =>
        {
            Running.TryRemove(name, out _);
            RunningKind.TryRemove(name, out _);
            Log($"[{name}] finished (exit {p.ExitCode})");
            Changed?.Invoke();
        };
        RunningKind[name] = script == "validate.js" ? "validate" : "launch";
        Running[name] = p;
        p.Start();
        p.BeginOutputReadLine();
        p.BeginErrorReadLine();
        Changed?.Invoke();
    }

    static string Prefixed(string name, string line)
    {
        var s = line.Trim();
        return s.StartsWith("[" + name + "]", StringComparison.Ordinal) ? s : $"[{name}] {s}";
    }

    public static void Log(string line)
    {
        var clean = line.Trim();
        if (clean.Length > 0) LogLine?.Invoke(clean);
    }

    public static void KillProfile(string name)
    {
        if (Running.TryGetValue(name, out var proc))
        {
            try { proc.Kill(entireProcessTree: true); } catch { }
            Running.TryRemove(name, out _);
            RunningKind.TryRemove(name, out _);
        }
        else if (IsExternal(name))
        {
            KillExternal(name);
        }
        Changed?.Invoke();
    }

    static bool IsExternal(string name)
    {
        lock (_extLock) return _external.Contains(name);
    }

    static void KillExternal(string name)
    {
        try
        {
            var ps =
                "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -match 'uber-spoof' -and $_.CommandLine -match 'profiles[\\\\/]" +
                name + "[\\\\/]userdata' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
            var psi = new ProcessStartInfo
            {
                FileName = "powershell",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            psi.ArgumentList.Add("-NoProfile");
            psi.ArgumentList.Add("-Command");
            psi.ArgumentList.Add(ps);
            using var p = Process.Start(psi);
            p?.WaitForExit(8000);
        }
        catch { }
        lock (_extLock) _external.Remove(name);
    }

    /// <summary>Detect Chrome windows started by another process (e.g. after this app restarted).</summary>
    public static void RefreshExternal()
    {
        var names = new HashSet<string>();
        try
        {
            var ps =
                "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -match 'uber-spoof' } | ForEach-Object { $_.CommandLine }";
            var psi = new ProcessStartInfo
            {
                FileName = "powershell",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            psi.ArgumentList.Add("-NoProfile");
            psi.ArgumentList.Add("-Command");
            psi.ArgumentList.Add(ps);
            using var p = Process.Start(psi);
            if (p is not null)
            {
                var output = p.StandardOutput.ReadToEnd();
                p.WaitForExit(5000);
                foreach (var line in output.Split('\n'))
                {
                    var m = System.Text.RegularExpressions.Regex.Match(line, @"profiles[\\/]([^\\/]+)[\\/]userdata");
                    if (m.Success) names.Add(m.Groups[1].Value);
                }
            }
        }
        catch { }

        bool diff;
        lock (_extLock)
        {
            diff = !names.SetEquals(_external);
            _external = names;
        }
        if (diff) Changed?.Invoke();
    }

    public static void DeleteProfile(string name)
    {
        KillProfile(name);
        var dir = Path.Combine(ProfilesDir, name);
        // Chrome may hold the profile for a few seconds after the kill.
        for (int i = 0; i < 20; i++)
        {
            try
            {
                if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true);
                Log($"[{name}] deleted");
                return;
            }
            catch
            {
                Thread.Sleep(400);
            }
        }
        // Folder still locked: at least hide it from the list so it can't affect numbering history.
        try
        {
            foreach (var f in new[] { "profile.json", "validation.json" })
            {
                var fp = Path.Combine(dir, f);
                if (File.Exists(fp)) File.Delete(fp);
            }
        }
        catch { }
        Log($"[{name}] delete failed (folder still in use)");
    }

    public static void DeleteAll()
    {
        if (!Directory.Exists(ProfilesDir)) return;
        foreach (var d in Directory.GetDirectories(ProfilesDir))
        {
            var n = Path.GetFileName(d);
            if (n.StartsWith('.')) continue; // keep .gitkeep etc.
            DeleteProfile(n);
        }
    }

    public static void OpenProfilesFolder()
    {
        try { Process.Start(new ProcessStartInfo("explorer.exe", ProfilesDir) { UseShellExecute = true }); } catch { }
    }

    public static List<ProfileVm> LoadProfiles()
    {
        var list = new List<ProfileVm>();
        if (!Directory.Exists(ProfilesDir)) return list;

        foreach (var dir in Directory.GetDirectories(ProfilesDir))
        {
            var name = Path.GetFileName(dir);
            var pfile = Path.Combine(dir, "profile.json");
            if (!File.Exists(pfile)) continue;

            string created = "";
            string device = "";
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(pfile));
                var rootEl = doc.RootElement;
                if (rootEl.TryGetProperty("createdAt", out var ca) && ca.ValueKind == JsonValueKind.String)
                {
                    var s = ca.GetString() ?? "";
                    if (DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var dt))
                        created = dt.ToLocalTime().ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture);
                }
                if (rootEl.TryGetProperty("fingerprint", out var fp))
                {
                    var parts = new List<string>();
                    if (fp.TryGetProperty("screen", out var scr))
                    {
                        int w = scr.TryGetProperty("w", out var we) ? we.GetInt32() : 0;
                        int h = scr.TryGetProperty("h", out var he) ? he.GetInt32() : 0;
                        double dpr = scr.TryGetProperty("dpr", out var de) && de.ValueKind == JsonValueKind.Number ? de.GetDouble() : 1;
                        if (w > 0) parts.Add($"{w}x{h}" + (Math.Abs(dpr - 1) > 0.05 ? $" @{dpr:0.##}x" : ""));
                    }
                    if (fp.TryGetProperty("hardwareConcurrency", out var hc)) parts.Add($"{hc.GetInt32()} cores");
                    if (fp.TryGetProperty("webgl", out var gl) && gl.TryGetProperty("unmaskedRenderer", out var rd))
                        parts.Add(ShortGpu(rd.GetString() ?? ""));
                    device = string.Join(" · ", parts.Where(x => x.Length > 0));
                }
            }
            catch { }

            string fjsId = null!, dId = null!, cf = "not checked";
            int? score = null; int fjsCalls = 0;
            var vfile = Path.Combine(dir, "validation.json");
            if (File.Exists(vfile))
            {
                try
                {
                    using var doc = JsonDocument.Parse(File.ReadAllText(vfile));
                    if (doc.RootElement.TryGetProperty("checks", out var chk))
                    {
                        if (chk.TryGetProperty("fjs_visitor_id", out var fv) && fv.ValueKind == JsonValueKind.String) fjsId = fv.GetString();
                        if (chk.TryGetProperty("fjs_suspect_score", out var sc) && sc.ValueKind == JsonValueKind.Number) score = sc.GetInt32();
                        if (chk.TryGetProperty("fjs_calls", out var fc) && fc.ValueKind == JsonValueKind.Number) fjsCalls = fc.GetInt32();
                        if (chk.TryGetProperty("cf_challenge", out var cfv))
                        {
                            if (cfv.ValueKind == JsonValueKind.True) cf = "challenged";
                            else if (cfv.ValueKind == JsonValueKind.False) cf = "passed";
                        }
                        if (chk.TryGetProperty("dId", out var dv) && dv.ValueKind == JsonValueKind.String) dId = dv.GetString();
                    }
                }
                catch { }
            }

            string state = StateOf(name);
            bool validating = state == "validating";
            bool running = state == "open";
            var vm = new ProfileVm
            {
                Name = name,
                Created = created,
                Device = device,
                Fjs = !string.IsNullOrEmpty(fjsId) ? fjsId : (fjsCalls == 0 ? "not run" : "none"),
                FjsBrush = !string.IsNullOrEmpty(fjsId) ? GreenBrush : AmberBrush,
                Cf = cf,
                CfBrush = cf == "passed" ? GreenBrush : (cf == "challenged" ? RedBrush : AmberBrush),
                Did = string.IsNullOrEmpty(dId) ? "—" : dId,
                Running = running,
                Validating = validating,
                Status = validating ? "Running\u2026" : (running ? "Open" : "Closed"),
                StatusBrush = validating ? AmberBrush : (running ? GreenBrush : DimBrush),
            };

            var (scoreText, fg, bg) = score switch
            {
                null => ("—", DimBrush, ChipBrush),
                <= 10 => (score.Value.ToString(CultureInfo.InvariantCulture), GreenBrush, GreenSoft),
                <= 20 => (score.Value.ToString(CultureInfo.InvariantCulture), AmberBrush, AmberSoft),
                _ => (score.Value.ToString(CultureInfo.InvariantCulture), RedBrush, RedSoft),
            };
            list.Add(new ProfileVm
            {
                Name = vm.Name, Created = vm.Created, Device = vm.Device, Fjs = vm.Fjs, FjsBrush = vm.FjsBrush,
                Cf = vm.Cf, CfBrush = vm.CfBrush, Did = vm.Did, Running = vm.Running, Validating = vm.Validating, Status = vm.Status,
                StatusBrush = vm.StatusBrush, ScoreText = scoreText, ScoreFg = fg, ScoreBg = bg,
            });
        }

        return list.OrderBy(p => ProfileOrder(p.Name)).ThenBy(p => p.Name, StringComparer.Ordinal).ToList();
    }

    static int ProfileOrder(string name) =>
        name.Length > 1 && name[0] == 'p' && int.TryParse(name.AsSpan(1), out var n) ? n : int.MaxValue;

    static string ShortGpu(string s)
    {
        // "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)" -> "RTX 3060"
        var m = System.Text.RegularExpressions.Regex.Match(s, @"ANGLE\s*\([^,]+,\s*(.+?)(?:\s+Direct3D11|\s+vs_|\s*,|$)");
        var name = m.Success ? m.Groups[1].Value : s;
        return name
            .Replace("NVIDIA GeForce ", "").Replace("AMD Radeon ", "").Replace("Intel(R) ", "")
            .Replace("Iris(R) ", "Iris ").Replace(" Graphics", "").Replace("Direct3D11", "").Trim();
    }
}
