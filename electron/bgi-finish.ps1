param(
    [Parameter(Mandatory=$true)][int]$InstallerPid,
    [Parameter(Mandatory=$true)][string]$InstallerPath,
    [Parameter(Mandatory=$true)][string]$AppPath,
    [Parameter(Mandatory=$true)][string]$ExpectedVersion
)
$ErrorActionPreference = 'Stop'
$installer = Get-Process -Id $InstallerPid -ErrorAction SilentlyContinue
if (!$installer -or $installer.SessionId -ne (Get-Process -Id $PID).SessionId) { return }
# Pin the original process before it replaces its own executable.
$null = $installer.Handle
if ($installer.Path -ne $InstallerPath -or $installer.HasExited) { return }

Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$owner = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::ProcessIdProperty, $InstallerPid)
$desktop = [Windows.Automation.AutomationElement]::RootElement
$expected = ($ExpectedVersion -replace '^v','') -replace '\+.*$',''

# The managed UI Automation client may expose a WebView2 page only as
# Chrome_RenderWidgetHostHWND. Read its accessible text and button roles.
Add-Type -ReferencedAssemblies Accessibility -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Accessibility;
public static class BgiWebControls {
    public class Item {
        public string Name;
        public bool Button;
    }
    [DllImport("oleacc.dll")]
    static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint objectId, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IAccessible root);
    [DllImport("oleacc.dll")]
    static extern int AccessibleChildren(IAccessible parent, int start, int count, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex=2)] object[] children, out int actual);
    public static List<Item> Read(IntPtr hwnd) {
        var labels = new List<Item>();
        Guid iid = typeof(IAccessible).GUID;
        IAccessible root;
        if (AccessibleObjectFromWindow(hwnd,0xfffffffc,ref iid,out root)==0) Collect(root,labels,0);
        return labels;
    }
    static void Collect(IAccessible node, List<Item> labels, int depth) {
        if (depth>24 || labels.Count>400 || node==null) return;
        int state = Convert.ToInt32(node.get_accState(0));
        if ((state & 0x8000)!=0) return; // STATE_SYSTEM_INVISIBLE
        labels.Add(new Item {
            Name = node.get_accName(0),
            Button = Convert.ToInt32(node.get_accRole(0))==43 && (state & 1)==0
        });
        int count=Math.Min(node.accChildCount,128), actual;
        if (count<=0) return;
        var children=new object[count];
        if (AccessibleChildren(node,0,count,children,out actual)<0) return;
        for(int i=0;i<actual;i++) Collect(children[i] as IAccessible,labels,depth+1);
    }
}
'@

function Get-BgiControls($Window) {
    $controls = $Window.FindAll([Windows.Automation.TreeScope]::Descendants,
        [Windows.Automation.Condition]::TrueCondition)
    foreach ($control in $controls) {
        $info = $control.Current
        if ($info.ClassName -eq 'Chrome_RenderWidgetHostHWND' -and $info.NativeWindowHandle) {
            [BgiWebControls]::Read([IntPtr]$info.NativeWindowHandle)
        } elseif ($info.Name) {
            $button = $info.ControlType -eq [Windows.Automation.ControlType]::Button -or
                $info.ClassName -match '^(WindowsForms\d+\.)?Button(\.|$)'
            [PSCustomObject]@{Name=$info.Name; Button=($button -and $info.IsEnabled)}
        }
    }
}

function Test-BgiFinishWindow($Window) {
    $blocked = '失败|错误|取消安装|正在安装|正在更新|(?:重启|重新启动)\s*(?:您的?|本机)?\s*(?:系统|电脑|计算机|Windows)|failed|error|reboot|restart (your )?(computer|PC|Windows)'
    if ($Window.Current.Name -match $blocked) { return $false }
    $done = $false
    $launch = $false
    $restart = $false
    foreach ($control in (Get-BgiControls $Window)) {
        $label = ([string]$control.Name).Trim()
        if (!$label) { continue }
        if ($label -match $blocked) { return $false }
        if ($label -match '^(?:BetterGI\s*)?(?:更新完成|安装完成|已完成更新|更新成功|安装成功|您已安装最新版本|已是最新版本|已安装最新版本|Update complete|Installation complete|Already up to date)[！!。.]?$') {
            $done = $true
        }
        if (!$control.Button) { continue }
        if ($label -match '^(?:立即)?(?:重启|重新启动|Restart)(?:\s*(?:BGI|BetterGI))?$') { $restart = $true }
        if ($label -match '^(?:立即)?(?:启动|运行|Launch)(?:\s*(?:BGI|BetterGI))?$') { $launch = $true }
    }
    return $restart -or ($done -and $launch)
}

$previous = 0
while (!$installer.WaitForExit(1200)) {
    try {
        $actual = (Get-Item -LiteralPath $AppPath).VersionInfo.ProductVersion
        if ((($actual -replace '^v','') -replace '\+.*$','') -ne $expected) { $previous = 0; continue }
        $match = $null
        # WebView2 descendants can belong to renderer processes. Only inspect
        # windows whose top-level HWND belongs to this exact installer.
        foreach ($window in $desktop.FindAll([Windows.Automation.TreeScope]::Children, $owner)) {
            if (Test-BgiFinishWindow $window) { $match = $window; break }
        }
        if (!$match) { $previous = 0; continue }
        $hwnd = $match.Current.NativeWindowHandle
        if ($hwnd -and $hwnd -eq $previous -and !$installer.HasExited -and $match.Current.ProcessId -eq $InstallerPid) {
            # Let the queue launch startOneDragon with the selected profile.
            # Launch/Restart here would open a second, unconfigured instance.
            $match.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).Close()
            return
        }
        $previous = $hwnd
    } catch {
        # The installer switches windows during self-update.
        $previous = 0
    }
}
