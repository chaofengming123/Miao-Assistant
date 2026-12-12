using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;

static class GameWindow
{
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rectangle rect);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    static int InspectGame(string file, bool capture)
    {
        SetProcessDPIAware();
        string name = Path.GetFileNameWithoutExtension(file);
        if (!name.Equals("YuanShen",StringComparison.OrdinalIgnoreCase) && name != "GenshinImpact" && name != "StarRail" && name != "Endfield") return 1;
        int session = Process.GetCurrentProcess().SessionId;
        foreach (var game in Process.GetProcessesByName(name))
        using (game)
        {
            if (game.SessionId != session || !String.Equals(game.MainModule.FileName, file, StringComparison.OrdinalIgnoreCase)) continue;
            var window = game.MainWindowHandle;
            Rectangle area;
            uint pid;
            GetWindowThreadProcessId(window, out pid);
            if (window == IntPtr.Zero || pid != game.Id || IsIconic(window) || !GetClientRect(window, out area)
                || area.Width <= 0 || area.Height <= 0) continue;
            if (!capture)
            {
                Console.WriteLine("{0}x{1}",area.Width,area.Height);
                return 0;
            }
            if (area.Width < 640 || area.Height < 360 || area.Width > 7680 || area.Height > 4320) continue;
            using (var image = new Bitmap(area.Width, area.Height, System.Drawing.Imaging.PixelFormat.Format24bppRgb))
            {
                using (var graphics = Graphics.FromImage(image))
                {
                    var dc = graphics.GetHdc();
                    try { if (!PrintWindow(window, dc, 3)) return 2; }
                    finally { graphics.ReleaseHdc(dc); }
                }
                GetWindowThreadProcessId(window, out pid);
                if (game.HasExited || pid != game.Id) return 3;
                using (var output = new MemoryStream())
                {
                    image.Save(output, System.Drawing.Imaging.ImageFormat.Jpeg);
                    output.WriteTo(Console.OpenStandardOutput());
                }
                return 0;
            }
        }
        return 4;
    }

    [STAThread] static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--identity")
        {
            using (var identity = System.Security.Principal.WindowsIdentity.GetCurrent())
            {
                var principal = new System.Security.Principal.WindowsPrincipal(identity);
                bool admin = principal.IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
                Console.WriteLine("{0} {1}", admin ? "admin" : "user", Process.GetCurrentProcess().SessionId);
            }
            return 0;
        }
        if (args.Length == 2 && (args[0] == "--capture-game" || args[0] == "--game-size"))
        {
            try { return InspectGame(args[1],args[0] == "--capture-game"); }
            catch { return 5; }
        }
        return 1;
    }
}
