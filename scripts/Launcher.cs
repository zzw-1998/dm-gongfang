using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

internal static class Launcher {
    static string At(string root, string relative) { return Path.Combine(root, relative); }
    static bool IsReady(string url) {
        try {
            var request = (HttpWebRequest)WebRequest.Create(url + "api/identity");
            request.Timeout = 450;
            request.Proxy = null;
            using (var response = request.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream())) {
                var identity = reader.ReadToEnd();
                string version = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
                // 0.4.0 reports dm-gongfang. Older installs still report personal-dm-workbench.
                bool known = identity.Contains("\"app\":\"dm-gongfang\"") || identity.Contains("\"app\":\"personal-dm-workbench\"");
                return known && identity.Contains("\"version\":\"" + version + "\"");
            }
        } catch (WebException) { return false; }
    }
    static void AppWindow(out int x, out int y, out int w, out int h) {
        var work = Screen.PrimaryScreen.WorkingArea;
        w = (int)Math.Round(work.Width * 0.80);
        h = (int)Math.Round(w * 9.0 / 16.0);
        if (h > (int)Math.Round(work.Height * 0.84)) {
            h = (int)Math.Round(work.Height * 0.84);
            w = (int)Math.Round(h * 16.0 / 9.0);
        }
        int minW = Math.Min(work.Width - 40, 1024), minH = Math.Min(work.Height - 40, 600);
        if (w < minW) w = minW;
        if (h < minH) h = minH;
        if (w > work.Width - 40) w = work.Width - 40;
        if (h > work.Height - 40) h = work.Height - 40;
        x = work.Left + Math.Max(0, (work.Width - w) / 2);
        y = work.Top + Math.Max(0, (work.Height - h) / 2);
    }
    static int MatchingBrace(string json, int open) {
        int depth = 0;
        bool inside = false, escaped = false;
        for (int i = open; i < json.Length; i++) {
            char c = json[i];
            if (inside) {
                if (escaped) escaped = false;
                else if (c == '\\') escaped = true;
                else if (c == '"') inside = false;
                continue;
            }
            if (c == '"') { inside = true; continue; }
            if (c == '{') depth++;
            else if (c == '}') { if (--depth == 0) return i; }
        }
        return -1;
    }
    static string RefreshPlacement(string json, int x, int y, int w, int h) {
        int right = x + w, bottom = y + h;
        string block = "\"bottom\":" + bottom + ",\"left\":" + x + ",\"maximized\":false,\"right\":" + right + ",\"top\":" + y;
        var ordered = new Regex("\"bottom\"\\s*:\\s*-?\\d+\\s*,\\s*\"left\"\\s*:\\s*-?\\d+\\s*,\\s*\"maximized\"\\s*:\\s*(?:true|false)\\s*,\\s*\"right\"\\s*:\\s*-?\\d+\\s*,\\s*\"top\"\\s*:\\s*-?\\d+");
        foreach (string key in new[] { "\"app_window_placement\"", "\"window_placement\"" }) {
            int start = 0;
            while ((start = json.IndexOf(key, start, StringComparison.Ordinal)) >= 0) {
                int brace = json.IndexOf('{', start + key.Length);
                if (brace < 0) break;
                int end = MatchingBrace(json, brace);
                if (end < 0) break;
                string body = json.Substring(brace, end - brace + 1);
                string next = ordered.Replace(body, block);
                if (next == body && body.IndexOf("\"bottom\"", StringComparison.Ordinal) >= 0 && body.IndexOf("\"left\"", StringComparison.Ordinal) >= 0 && body.IndexOf("\"maximized\"", StringComparison.Ordinal) >= 0 && body.IndexOf("\"right\"", StringComparison.Ordinal) >= 0 && body.IndexOf("\"top\"", StringComparison.Ordinal) >= 0) {
                    next = Regex.Replace(body, "\"bottom\"\\s*:\\s*-?\\d+", "\"bottom\":" + bottom);
                    next = Regex.Replace(next, "\"left\"\\s*:\\s*-?\\d+", "\"left\":" + x);
                    next = Regex.Replace(next, "\"maximized\"\\s*:\\s*(?:true|false)", "\"maximized\":false");
                    next = Regex.Replace(next, "\"right\"\\s*:\\s*-?\\d+", "\"right\":" + right);
                    next = Regex.Replace(next, "\"top\"\\s*:\\s*-?\\d+", "\"top\":" + y);
                }
                if (next != body) json = json.Substring(0, brace) + next + json.Substring(end + 1);
                start = brace + (next != body ? next.Length : body.Length);
            }
        }
        return json;
    }
    static void PatchProfile(string profile, int x, int y, int w, int h) {
        try {
            string file = Path.Combine(profile, @"Default\Preferences");
            if (!File.Exists(file)) return;
            string text = File.ReadAllText(file);
            string next = RefreshPlacement(text, x, y, w, h);
            if (next != text) File.WriteAllText(file, next, new UTF8Encoding(false));
        } catch { }
    }
    [STAThread]
    static int Main(string[] args) {
        bool check = args.Length == 1 && args[0] == "--check";
        if (args.Length != 0 && !check) return 2;
        try {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            bool layered = File.Exists(At(root, @"app\integration\server.js"));
            string software = layered ? At(root, "app") : root;
            int port;
            if (!int.TryParse(Environment.GetEnvironmentVariable("DM_WORKBENCH_PORT") ?? "3026", out port) || port < 1 || port > 65535)
                throw new Exception("端口设置无效。");
            string url = "http://127.0.0.1:" + port + "/";
            if (!IsReady(url)) {
                var probe = new TcpListener(IPAddress.Loopback, port);
                try { probe.Start(); } catch (SocketException) { throw new Exception("端口已被其他程序占用。可设置 DM_WORKBENCH_PORT 后重试。"); }
                finally { probe.Stop(); }
                if (!File.Exists(At(software, @"dist\index.html"))) throw new Exception("请先按 README 构建界面。");
                string node = Environment.GetEnvironmentVariable("DM_WORKBENCH_NODE");
                if (String.IsNullOrWhiteSpace(node))
                    node = File.Exists(At(software, @"runtime\node.exe")) ? At(software, @"runtime\node.exe") : "node.exe";
                var start = new ProcessStartInfo(node, "integration/server.js") {WorkingDirectory=software, UseShellExecute=false, CreateNoWindow=true};
                start.EnvironmentVariables["DM_WORKBENCH_PORT"] = port.ToString();
                if (layered) start.EnvironmentVariables["DM_WORKBENCH_HOME"] = root.TrimEnd('\\', '/');
                using (var child = Process.Start(start)) {
                    for (int i=0; i<60 && !IsReady(url); i++) { if(child.HasExited) break; Thread.Sleep(100); }
                    if (!IsReady(url)) throw new Exception("服务未能启动。请检查 Node 版本和端口，或从终端运行 npm start 查看提示。");
                    if (check && !child.HasExited) { child.Kill(); child.WaitForExit(); }
                }
            }
            if (check) return 0;
            string edge = At(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe");
            string chrome = At(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe");
            string browser = File.Exists(edge) ? edge : chrome;
            if (File.Exists(browser)) {
                string profile = At(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"DMWorkbench\edge-app-profile");
                int x, y, w, h;
                AppWindow(out x, out y, out w, out h);
                PatchProfile(profile, x, y, w, h);
                var start = new ProcessStartInfo(browser, "--user-data-dir=\"" + profile + "\" --app=" + url + " --window-size=" + w + "," + h + " --window-position=" + x + "," + y) {UseShellExecute=false};
                Process.Start(start);
            } else Process.Start(new ProcessStartInfo(url) {UseShellExecute=true});
            return 0;
        } catch (Exception e) {
            if (check) Console.Error.WriteLine(e.Message);
            else MessageBox.Show(e.Message, "DM 工坊", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 1;
        }
    }
}
