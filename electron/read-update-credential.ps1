param([Parameter(Mandatory=$true)][string]$InstallDir)
$ErrorActionPreference = 'Stop'
# Read only MAA's own MirrorChyan field. No credential enumeration or file writes.
$configPath = Join-Path $InstallDir 'config\gui.new.json'
if (-not (Test-Path -LiteralPath $configPath)) { $configPath = Join-Path $InstallDir 'config\gui.json' }
$settings = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
$encrypted = [string]$settings.Update.MirrorChyanCdk
if (-not $encrypted.StartsWith('AQAAANCMnd8B')) { exit 0 }
Add-Type -AssemblyName System.Security
try {
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($encrypted), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Write([Text.Encoding]::UTF8.GetString($bytes))
    [Array]::Clear($bytes, 0, $bytes.Length)
} catch { exit 1 }
