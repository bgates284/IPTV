using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Threading;
using System.Windows.Forms;

namespace STREAM
{
    internal static class Program
    {
        [STAThread]
        static void Main()
        {
            // Initialize application visual styles and settings
            Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            // The splash runs on its own thread so it keeps animating while the main window is built (VLC, the
            // playlist and artwork caches take a few seconds); it closes once the main window is on screen.
            SplashScreen.Start();
            var main = new MainForm();
            main.Shown += (_, _) => { SplashScreen.Dismiss(); main.Activate(); };
            Application.Run(main);
        }
    }

    /// <summary>A small "STREAM is loading" window shown from launch until the main window appears.</summary>
    internal sealed class SplashScreen : Form
    {
        private static readonly Color Back = Color.FromArgb(11, 13, 22), Ink = Color.White, Dim = Color.FromArgb(163, 169, 196), Glow = Color.FromArgb(0, 242, 254);
        private readonly System.Windows.Forms.Timer tick = new() { Interval = 16 };
        private readonly DateTime started = DateTime.UtcNow;
        private readonly Bitmap? logo;

        private SplashScreen()
        {
            FormBorderStyle = FormBorderStyle.None; StartPosition = FormStartPosition.CenterScreen;
            ShowInTaskbar = true; Text = "STREAM"; BackColor = Back; DoubleBuffered = true; TopMost = true;
            using (var stream = typeof(SplashScreen).Assembly.GetManifestResourceStream("Stream.AppIcon"))
                if (stream != null) { using var all = new Icon(stream); using (var large = new Icon(all, 256, 256)) logo = large.ToBitmap(); Icon = (Icon)all.Clone(); }
            float k = DeviceDpi / 96f;
            Size = new Size((int)(340 * k), (int)(230 * k));
            // Every frame checks whether the main window has asked us to go, so a Dismiss that arrives before this
            // window's handle exists (a slow first start) is never lost; a minute is the hard limit regardless.
            tick.Tick += (_, _) =>
            {
                if (dismissed || DateTime.UtcNow - started > TimeSpan.FromSeconds(60)) { tick.Stop(); Close(); }
                else Invalidate();
            };
        }

        private static volatile bool dismissed;
        private static SplashScreen? current;

        /// <summary>Shows the splash on its own UI thread, waiting briefly so it is up before the main window is built.</summary>
        public static void Start()
        {
            using var ready = new ManualResetEventSlim();
            var thread = new Thread(() =>
            {
                try
                {
                    if (dismissed) return;
                    var splash = current = new SplashScreen();
                    splash.Shown += (_, _) => { try { ready.Set(); } catch (ObjectDisposedException) { } };
                    Application.Run(splash);
                }
                catch (Exception) { } // a splash is never worth failing start-up for
                finally { try { ready.Set(); } catch (ObjectDisposedException) { } }
            }) { IsBackground = true, Name = "Splash" };
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            ready.Wait(2000);
        }

        /// <summary>Closes the splash: now if it is on screen, otherwise as soon as it gets there.</summary>
        public static void Dismiss()
        {
            dismissed = true;
            var splash = current;
            try { if (splash != null && splash.IsHandleCreated && !splash.IsDisposed) splash.BeginInvoke(splash.Close); }
            catch (InvalidOperationException) { }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            if (dismissed) { Close(); return; }
            tick.Start();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            float k = DeviceDpi / 96f;
            using var path = Round(new RectangleF(0, 0, Width, Height), 16 * k);
            Region = new Region(path);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; float k = DeviceDpi / 96f;
            g.SmoothingMode = SmoothingMode.AntiAlias; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            using (var border = new Pen(Color.FromArgb(60, Glow), Math.Max(1f, k)))
            using (var frame = Round(new RectangleF(k / 2, k / 2, Width - k, Height - k), 16 * k))
                g.DrawPath(border, frame);

            // The icon breathes gently so it is clear the app is still working.
            float t = (float)(DateTime.UtcNow - started).TotalSeconds;
            float size = 72 * k * (1f + 0.04f * MathF.Sin(t * 3f));
            var iconRect = new RectangleF((Width - size) / 2, 34 * k + (72 * k - size) / 2, size, size);
            if (logo != null) g.DrawImage(logo, iconRect);

            using var title = new Font("Segoe UI", 18f, FontStyle.Bold);
            using var line = new Font("Segoe UI", 10f);
            var centre = new StringFormat { Alignment = StringAlignment.Center };
            using (var ink = new SolidBrush(Ink)) g.DrawString("STREAM", title, ink, new RectangleF(0, 114 * k, Width, 40 * k), centre);
            string dots = new('.', 1 + (int)(t * 2.5f) % 3);
            using (var dim = new SolidBrush(Dim)) g.DrawString("Loading" + dots.PadRight(3), line, dim, new RectangleF(0, 150 * k, Width, 24 * k), centre);

            // An indeterminate bar: a glowing segment sweeping across a faint track.
            var track = new RectangleF(48 * k, 190 * k, Width - 96 * k, 4 * k);
            using (var faint = new SolidBrush(Color.FromArgb(40, Ink))) using (var p = Round(track, 2 * k)) g.FillPath(faint, p);
            float phase = (t * 0.7f) % 1f, segment = track.Width * 0.3f;
            float x = track.Left - segment + (track.Width + segment) * (0.5f - 0.5f * MathF.Cos(phase * MathF.PI));
            var bar = RectangleF.Intersect(new RectangleF(x, track.Top, segment, track.Height), track);
            if (bar.Width > 1)
            {
                using var p = Round(bar, 2 * k);
                using var fill = new LinearGradientBrush(new RectangleF(x - 1, track.Top, segment + 2, track.Height), Color.FromArgb(0, Glow), Glow, 0f)
                { InterpolationColors = new ColorBlend { Colors = new[] { Color.FromArgb(0, Glow), Glow, Color.FromArgb(0, Glow) }, Positions = new[] { 0f, 0.5f, 1f } } };
                g.FillPath(fill, p);
            }
        }

        private static GraphicsPath Round(RectangleF r, float radius)
        {
            float d = Math.Min(radius * 2, Math.Min(r.Width, r.Height));
            var path = new GraphicsPath();
            if (d <= 0) { path.AddRectangle(r); return path; }
            path.AddArc(r.Left, r.Top, d, d, 180, 90); path.AddArc(r.Right - d, r.Top, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); path.AddArc(r.Left, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure(); return path;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) { tick.Dispose(); logo?.Dispose(); }
            base.Dispose(disposing);
        }
    }
}
