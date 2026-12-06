param([Parameter(Mandatory=$true)][string]$TargetExe,[string]$ArgumentsBase64='',[Parameter(Mandatory=$true)][long]$OwnerHandle)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DeskElevation {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    public struct Info {
        public int cbSize;
        public uint fMask;
        public IntPtr hwnd;
        public string lpVerb;
        public string lpFile;
        public string lpParameters;
        public string lpDirectory;
        public int nShow;
        public IntPtr hInstApp;
        public IntPtr lpIDList;
        public string lpClass;
        public IntPtr hkeyClass;
        public uint dwHotKey;
        public IntPtr hIcon;
        public IntPtr hProcess;
    }
    [DllImport("shell32.dll", EntryPoint="ShellExecuteExW", CharSet=CharSet.Unicode, SetLastError=true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool Start(ref Info info);
    [DllImport("kernel32.dll")]
    public static extern uint GetProcessId(IntPtr process);
    [DllImport("kernel32.dll")]
    public static extern bool CloseHandle(IntPtr handle);
}
'@
$info=New-Object DeskElevation+Info
$info.cbSize=[Runtime.InteropServices.Marshal]::SizeOf($info)
# Keep the request associated with the visible manager window and wait for consent.
$info.fMask=0x140
$info.hwnd=[IntPtr]::new($OwnerHandle)
$info.lpVerb='runas'
$info.lpFile=$TargetExe
$info.lpParameters=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($ArgumentsBase64))
$info.lpDirectory=[IO.Path]::GetDirectoryName($TargetExe)
$info.nShow=1
$started=[DeskElevation]::Start([ref]$info)
$nativeError=if($started){0}else{[Runtime.InteropServices.Marshal]::GetLastWin32Error()}
$childId=0
if($info.hProcess -ne [IntPtr]::Zero){$childId=[DeskElevation]::GetProcessId($info.hProcess);$null=[DeskElevation]::CloseHandle($info.hProcess)}
@{started=$started;code=$nativeError;processId=$childId}|ConvertTo-Json -Compress
