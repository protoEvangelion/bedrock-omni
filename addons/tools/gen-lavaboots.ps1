# Generates rp/textures/items/lavaboots.png (16x16): dark iron boots with glowing
# orange lava trim.
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\items\lavaboots.png'
)

Add-Type -AssemblyName System.Drawing
$K = [System.Drawing.Color]::FromArgb(255, 18, 16, 16)
$m = [System.Drawing.Color]::FromArgb(255, 92, 96, 108)
$M = [System.Drawing.Color]::FromArgb(255, 150, 156, 170)
$l = [System.Drawing.Color]::FromArgb(255, 255, 140, 40)
$L = [System.Drawing.Color]::FromArgb(255, 255, 214, 120)

$bmp = New-Object System.Drawing.Bitmap 16, 16
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))
function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $bmp.SetPixel($x, $y, $col)
}
# left boot
for ($y = 4; $y -le 11; $y++) { for ($x = 2; $x -le 6; $x++) { Px $x $y $m } }
for ($x = 2; $x -le 8; $x++) { Px $x 11 $m; Px $x 12 $K }
for ($x = 2; $x -le 6; $x++) { Px $x 4 $K }
for ($y = 4; $y -le 11; $y++) { Px 1 $y $K; Px 7 $y $K }
for ($y = 5; $y -le 10; $y++) { Px 3 $y $l }
# right boot
for ($y = 4; $y -le 11; $y++) { for ($x = 9; $x -le 13; $x++) { Px $x $y $m } }
for ($x = 7; $x -le 13; $x++) { Px $x 11 $m; Px $x 12 $K }
for ($x = 9; $x -le 13; $x++) { Px $x 4 $K }
for ($y = 4; $y -le 11; $y++) { Px 8 $y $K; Px 14 $y $K }
for ($y = 5; $y -le 10; $y++) { Px 10 $y $l; Px 12 $y $M }
Px 4 5 $L; Px 11 5 $L
$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
