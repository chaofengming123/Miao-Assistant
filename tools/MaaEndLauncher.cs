using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("喵办 · MaaEnd 启动器")]
[assembly: AssemblyDescription("喵办 · MaaEnd 启动器")]
[assembly: AssemblyProduct("喵办 · MaaEnd 启动器")]

internal static class MaaEndLauncher
{
    // Keep in sync with maaEndLaunchEnv in electron/maa-launch.cjs.
    static string RuntimeDirectory(string file)
    {
        string id;
        using (var hash = SHA256.Create())
        {
            var bytes = hash.ComputeHash(Encoding.UTF8.GetBytes(file.ToLowerInvariant()));
            id = BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
        }
        var root = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(root, "MiaoAssistant", "MaaEnd", "runtime-" + id).PadRight(108, '0');
    }

    [STAThread]
    static int Main()
    {
        try
        {
            // Resolve only the installed sibling, never a caller-supplied command or working directory.
            var folder = AppDomain.CurrentDomain.BaseDirectory;
            var file = Path.Combine(folder, "MaaEnd.exe");
            if (!File.Exists(file)) throw new FileNotFoundException("请将启动器放在 MaaEnd.exe 所在的文件夹中。");
            var tmp = RuntimeDirectory(file);
            Directory.CreateDirectory(tmp);
            var start = new ProcessStartInfo(file) { UseShellExecute = false, WorkingDirectory = folder };
            start.EnvironmentVariables["TMP"] = tmp;
            using (var process = Process.Start(start))
            {
                if (process == null) throw new InvalidOperationException("MaaEnd 未启动。");
            }
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show(e.Message, "MaaEnd 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
