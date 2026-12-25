using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

namespace MagnetPlayerLauncher
{
    internal static class Program
    {
        private const string ResourceName = "magnet_player_payload";
        private const string ServiceExeName = "magnet-service.exe";
        private const string Url = "http://127.0.0.1:8765";
        private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);

        private static FormMain form;
        private static Process proc;
        private static bool closing;
        private static Timer browserTimer;
        private static string downloadDir;

        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            MigrateLegacyConfig();
            downloadDir = LoadDownloadDir();
            form = new FormMain();
            form.SetDownloadDir(downloadDir);
            form.StartRequested += OnStart;
            form.StopRequested += delegate { OnStop(true); };
            form.RestartRequested += OnRestart;
            form.OpenBrowserRequested += OpenBrowser;
            form.DownloadDirChanged += OnDownloadDirChanged;
            OnStart();
            Application.Run(form);
            closing = true;
            OnStop(false);
        }

        private static string ConfigPath
        {
            get
            {
                string baseDir = AppDomain.CurrentDomain.BaseDirectory;
                try
                {
                    string dataDir = Path.Combine(baseDir, "data");
                    Directory.CreateDirectory(dataDir);
                    string p = Path.Combine(dataDir, "download-dir.txt");
                    if (!File.Exists(p)) File.WriteAllText(p, "", Utf8NoBom);
                    return p;
                }
                catch
                {
                    // EXE 位于只读目录时，回退到用户应用数据目录
                    string appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MagnetPlayer", "data");
                    Directory.CreateDirectory(appData);
                    return Path.Combine(appData, "download-dir.txt");
                }
            }
        }

        // 兼容旧版本：把 EXE 同目录的 download-dir.txt 迁移进 data 文件夹
        private static void MigrateLegacyConfig()
        {
            try
            {
                string oldPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "download-dir.txt");
                if (!File.Exists(oldPath)) return;
                string saved = File.ReadAllText(oldPath, Encoding.UTF8).Trim().TrimStart('\ufeff');
                if (saved.Length > 0)
                {
                    string newPath = ConfigPath;
                    string existing = File.ReadAllText(newPath, Encoding.UTF8).Trim().TrimStart('\ufeff');
                    if (existing.Length == 0) File.WriteAllText(newPath, saved, Utf8NoBom);
                }
                File.Delete(oldPath);
            }
            catch {}
        }

        private static string LoadDownloadDir()
        {
            string fallback = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data");
            try
            {
                string p = ConfigPath;
                if (File.Exists(p))
                {
                    string saved = File.ReadAllText(p, Encoding.UTF8).Trim().TrimStart('\ufeff');
                    if (saved.Length > 0 && Path.IsPathRooted(saved)) return saved;
                }
            }
            catch {}
            return fallback;
        }

        private static void OnDownloadDirChanged(string dir)
        {
            bool wasRunning = proc != null && !proc.HasExited;
            try
            {
                Directory.CreateDirectory(dir);
                File.WriteAllText(ConfigPath, dir, Utf8NoBom);
            }
            catch (Exception ex)
            {
                form.AppendLog("[错误] 保存下载目录失败：" + ex.Message);
                return;
            }
            downloadDir = dir;
            form.SetDownloadDir(dir);
            form.AppendLog("下载目录已设为：" + dir);
            if (wasRunning)
            {
                form.AppendLog("正在重启服务以应用新目录……");
                OnRestart();
            }
            else
            {
                form.AppendLog("点击「运行」后生效");
            }
        }

        private static string PrepareService()
        {
            using (Stream rs = Assembly.GetExecutingAssembly().GetManifestResourceStream(ResourceName))
            {
                if (rs == null) throw new Exception("内嵌服务资源缺失，请重新生成 EXE");
                using (MemoryStream ms = new MemoryStream())
                {
                    rs.CopyTo(ms);
                    byte[] compressed = ms.ToArray();
                    string tag;
                    using (SHA256 sha = SHA256.Create())
                    {
                        tag = BitConverter.ToString(sha.ComputeHash(compressed), 0, 6).Replace("-", "").ToLowerInvariant();
                    }
                    string dir = Path.Combine(Path.GetTempPath(), "magnet-player-" + tag);
                    Directory.CreateDirectory(dir);
                    string exe = Path.Combine(dir, ServiceExeName);
                    string marker = Path.Combine(dir, "ready");
                    if (!File.Exists(exe) || !File.Exists(marker))
                    {
                        using (DeflateStream ds = new DeflateStream(new MemoryStream(compressed), CompressionMode.Decompress))
                        using (FileStream fs = new FileStream(exe, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            ds.CopyTo(fs);
                        }
                        File.WriteAllText(marker, "ok");
                    }
                    return exe;
                }
            }
        }

        private static void OnStart()
        {
            if (proc != null && !proc.HasExited) return;
            form.AppendLog("正在准备内置服务……");
            string exe;
            try
            {
                exe = PrepareService();
            }
            catch (Exception ex)
            {
                form.AppendLog("[错误] " + ex.Message);
                form.SetStatus(false, 0);
                return;
            }

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            ProcessStartInfo psi = new ProcessStartInfo(exe);
            psi.WorkingDirectory = baseDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            psi.EnvironmentVariables["MAGNET_PLAYER_DATA_DIR"] = downloadDir;
            psi.EnvironmentVariables["MAGNET_PLAYER_NO_BROWSER"] = "1";

            try
            {
                proc = new Process();
                proc.StartInfo = psi;
                proc.EnableRaisingEvents = true;
                proc.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) form.AppendLog(e.Data);
                    if (!closing && e.Data != null && e.Data.Contains("磁力网页播放器已启动")) ScheduleBrowser();
                };
                proc.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) form.AppendLog("[错误] " + e.Data);
                };
                proc.Exited += delegate(object sender, EventArgs e)
                {
                    int code = -1;
                    try { code = proc.ExitCode; } catch {}
                    form.SetStatus(false, 0);
                    form.AppendLog("服务已退出（代码 " + code + "）");
                };
                proc.Start();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                form.SetStatus(true, proc.Id);
                form.AppendLog("服务已启动，地址 " + Url);
            }
            catch (Exception ex)
            {
                form.AppendLog("[错误] 启动失败：" + ex.Message);
                form.SetStatus(false, 0);
            }
        }

        private static void ScheduleBrowser()
        {
            if (browserTimer != null) return;
            browserTimer = new Timer();
            browserTimer.Interval = 600;
            browserTimer.Tick += delegate(object sender, EventArgs e)
            {
                browserTimer.Stop();
                browserTimer.Dispose();
                browserTimer = null;
                OpenBrowser();
            };
            browserTimer.Start();
        }

        private static void OpenBrowser()
        {
            try
            {
                Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                form.AppendLog("[错误] 打开浏览器失败：" + ex.Message);
            }
        }

        private static void OnStop(bool log)
        {
            Process p = proc;
            proc = null;
            if (p == null) { if (log) form.SetStatus(false, 0); return; }
            try
            {
                if (!p.HasExited)
                {
                    p.Kill();
                    p.WaitForExit(3000);
                    if (log) form.AppendLog("服务已停止");
                }
            }
            catch (Exception ex)
            {
                if (log) form.AppendLog("[错误] 停止失败：" + ex.Message);
            }
            finally
            {
                try { p.Dispose(); } catch {}
                if (log) form.SetStatus(false, 0);
            }
        }

        private static void OnRestart()
        {
            form.AppendLog("正在重启服务……");
            OnStop(true);
            OnStart();
        }
    }

    internal class FormMain : Form
    {
        public event Action StartRequested;
        public event Action StopRequested;
        public event Action RestartRequested;
        public event Action OpenBrowserRequested;
        public event Action<string> DownloadDirChanged;

        private readonly Label statusLabel = new Label();
        private readonly Label pidLabel = new Label();
        private readonly Label dirLabel = new Label();
        private readonly Label authorLabel = new Label();
        private readonly TextBox logBox = new TextBox();
        private readonly Button btnStart = new Button();
        private readonly Button btnStop = new Button();
        private readonly Button btnRestart = new Button();
        private readonly Button btnDir = new Button();
        private int lineCount;

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
        private const uint WM_VSCROLL = 0x0115;
        private const int SB_TOP = 6;
        private const int SB_BOTTOM = 7;

        public FormMain()
        {
            Text = "磁力网页播放器";
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(472, 320);
            MinimumSize = new Size(380, 240);
            FormBorderStyle = FormBorderStyle.Sizable;
            ShowInTaskbar = true;
            Font = new Font("Microsoft YaHei", 9F);
            BackColor = Color.FromArgb(246, 247, 249);

            // 显式使用与 EXE 相同的图标，保证标题栏、任务栏、Alt+Tab 一致
            try
            {
                using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("app_icon"))
                {
                    Icon = s != null ? new Icon(s) : Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                }
            }
            catch
            {
                try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch {}
            }

            // Dock=Fill 的控件需先添加，Top/Bottom 栏后添加，避免顶部被按钮栏压住
            logBox.Dock = DockStyle.Fill;
            logBox.Multiline = true;
            logBox.ReadOnly = true;
            logBox.ScrollBars = ScrollBars.Vertical;
            logBox.BorderStyle = BorderStyle.None;
            logBox.BackColor = Color.White;
            logBox.Font = new Font("Consolas", 9F);
            logBox.Margin = Padding.Empty;
            Controls.Add(logBox);

            FlowLayoutPanel bar = new FlowLayoutPanel();
            bar.Dock = DockStyle.Top;
            bar.Height = 46;
            bar.Padding = new Padding(10, 9, 10, 6);
            bar.Margin = Padding.Empty;
            bar.FlowDirection = FlowDirection.LeftToRight;
            bar.WrapContents = false;

            statusLabel.Text = "● 已停止";
            statusLabel.ForeColor = Color.FromArgb(150, 155, 165);
            statusLabel.AutoSize = true;
            statusLabel.Width = 76;
            statusLabel.TextAlign = ContentAlignment.MiddleLeft;
            statusLabel.Margin = new Padding(0, 4, 6, 0);
            bar.Controls.Add(statusLabel);

            pidLabel.Text = "PID: -";
            pidLabel.ForeColor = Color.FromArgb(110, 115, 125);
            pidLabel.AutoSize = true;
            pidLabel.Width = 66;
            pidLabel.Margin = new Padding(0, 4, 6, 0);
            bar.Controls.Add(pidLabel);

            bar.Controls.Add(MakeButton(btnStart, "运行", 62, delegate { if (StartRequested != null) StartRequested(); }));
            bar.Controls.Add(MakeButton(btnStop, "停止", 62, delegate { if (StopRequested != null) StopRequested(); }));
            bar.Controls.Add(MakeButton(btnRestart, "重启", 62, delegate { if (RestartRequested != null) RestartRequested(); }));
            bar.Controls.Add(MakeButton(btnDir, "下载目录", 76, delegate { ChooseDir(); }));
            Controls.Add(bar);

            dirLabel.Dock = DockStyle.Bottom;
            dirLabel.Height = 24;
            dirLabel.BackColor = Color.FromArgb(238, 241, 246);
            dirLabel.ForeColor = Color.FromArgb(90, 98, 110);
            dirLabel.TextAlign = ContentAlignment.MiddleLeft;
            dirLabel.Padding = new Padding(12, 0, 8, 0);
            dirLabel.AutoEllipsis = true;
            dirLabel.Cursor = Cursors.Hand;
            dirLabel.Click += delegate { ChooseDir(); };
            Controls.Add(dirLabel);

            LinkLabel link = new LinkLabel();
            link.Dock = DockStyle.Bottom;
            link.Height = 26;
            link.Text = "http://127.0.0.1:8765";
            link.LinkColor = Color.FromArgb(37, 99, 235);
            link.TextAlign = ContentAlignment.MiddleLeft;
            link.Padding = new Padding(12, 0, 0, 0);
            link.LinkClicked += delegate(object sender, LinkLabelLinkClickedEventArgs e)
            {
                if (OpenBrowserRequested != null) OpenBrowserRequested();
            };
            Controls.Add(link);

            authorLabel.Dock = DockStyle.Bottom;
            authorLabel.Height = 20;
            authorLabel.BackColor = Color.FromArgb(238, 241, 246);
            authorLabel.ForeColor = Color.FromArgb(120, 128, 140);
            authorLabel.Font = new Font("Microsoft YaHei", 8F);
            authorLabel.TextAlign = ContentAlignment.MiddleCenter;
            authorLabel.Text = "\u4F5C\u8005\uFF1A\uFEB4\uFEEC\u6F2B\u5EA6\u09E2\u6642\u5149\uFEB4 \u8054\u7CFBQ\u7FA4:1147689415";
            Controls.Add(authorLabel);

            SetStatus(false, 0);
        }

        private static Button MakeButton(Button b, string text, int width, EventHandler click)
        {
            b.Text = text;
            b.Width = width;
            b.Height = 28;
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderColor = Color.FromArgb(210, 215, 225);
            b.BackColor = Color.White;
            b.Margin = new Padding(0, 0, 6, 0);
            b.Click += click;
            return b;
        }

        public void SetDownloadDir(string dir)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action<string>(SetDownloadDir), dir); } catch {}
                return;
            }
            dirLabel.Text = "下载目录：" + dir;
        }

        private void ChooseDir()
        {
            using (FolderBrowserDialog dlg = new FolderBrowserDialog())
            {
                dlg.Description = "选择下载缓存目录";
                dlg.SelectedPath = (dirLabel.Text.StartsWith("下载目录：") ? dirLabel.Text.Substring(5) : "");
                dlg.ShowNewFolderButton = true;
                if (dlg.ShowDialog(this) == DialogResult.OK && DownloadDirChanged != null)
                {
                    DownloadDirChanged(dlg.SelectedPath.Trim());
                }
            }
        }

        public void SetStatus(bool running, int pid)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action<bool, int>(SetStatus), running, pid); } catch {}
                return;
            }
            statusLabel.Text = running ? "● 运行中" : "● 已停止";
            statusLabel.ForeColor = running ? Color.FromArgb(22, 163, 74) : Color.FromArgb(150, 155, 165);
            pidLabel.Text = running ? ("PID: " + pid) : "PID: -";
            btnStart.Enabled = !running;
            btnStop.Enabled = running;
            btnRestart.Enabled = true;
        }

        public void AppendLog(string text)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action<string>(AppendLog), text); } catch {}
                return;
            }
            try
            {
                // 不在末尾留空行，避免 ScrollToCaret 多滚一行把首行顶掉
                if (logBox.TextLength > 0) logBox.AppendText(Environment.NewLine);
                logBox.AppendText(DateTime.Now.ToString("HH:mm:ss") + " " + text);
                lineCount++;
                if (lineCount > 600)
                {
                    int cut = logBox.GetFirstCharIndexFromLine(150);
                    if (cut > 0)
                    {
                        logBox.Select(0, cut);
                        logBox.SelectedText = "";
                        lineCount -= 150;
                    }
                }
                // 内容未超出可视区时把光标留在开头并复位到顶部，保证第一行完整；超出时才滚到底部看最新日志
                int contentHeight = logBox.Lines.Length * (logBox.Font.Height + 1);
                if (contentHeight > logBox.ClientSize.Height)
                {
                    logBox.Select(logBox.TextLength, 0);
                    SendMessage(logBox.Handle, WM_VSCROLL, (IntPtr)SB_BOTTOM, IntPtr.Zero);
                }
                else
                {
                    logBox.Select(0, 0);
                    SendMessage(logBox.Handle, WM_VSCROLL, (IntPtr)SB_TOP, IntPtr.Zero);
                }
            }
            catch (ObjectDisposedException) {}
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
        }
    }
}
