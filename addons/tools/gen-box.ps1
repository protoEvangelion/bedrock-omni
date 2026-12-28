# Generates rp/textures/items/box.png (16x16): a wooden storage crate with iron bands.
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\items\box.png'
)
Add-Type -AssemblyName System.Drawing
$K = [System.Drawing.Color]::FromArgb(255, 20, 16, 12)
$w = [System.Drawing.Color]::FromArgb(255, 138, 90, 43)
$W = [System.Drawing.Color]::FromArgb(255, 186, 130, 62)
$d = [System.Drawing.Color]::FromArgb(255, 96, 60, 28)
$m = [System.Drawing.Color]::FromArgb(255, 150, 156, 170)
$bmp = New-Object System.Drawing.Bitmap 16, 16
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))
function Px([int]$x, [int]$y, $col) { if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }; $bmp.SetPixel($x, $y, $col) }
# crate body
for ($y = 3; $y -le 13; $y++) { for ($x = 2; $x -le 13; $x++) { Px $x $y $w } }
for ($y = 3; $y -le 5; $y++) { for ($x = 2; $x -le 13; $x++) { Px $x $y $W } }
for ($x = 2; $x -le 13; $x++) { Px $x 3 $K; Px $x 13 $K }
for ($y = 3; $y -le 13; $y++) { Px 2 $y $K; Px 13 $y $K }
# lid seam
for ($x = 3; $x -le 12; $x++) { Px $x 6 $d }
# iron bands
for ($y = 7; $y -le 12; $y++) { Px 4 $y $m; Px 5 $y $d; Px 10 $y $m; Px 11 $y $d }
# latch
Px 7 7 $m; Px 8 7 $m; Px 7 8 $m; Px 8 8 $m
$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
