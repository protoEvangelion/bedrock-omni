# Generates rp/textures/blocks/highlight.png (16x16 solid dark edge colour).
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\blocks\highlight.png'
)

Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 16, 16
$g = [System.Drawing.Graphics]::FromImage($bmp)
$c = [System.Drawing.Color]::FromArgb(255, 16, 16, 20)
$g.Clear($c)
$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
