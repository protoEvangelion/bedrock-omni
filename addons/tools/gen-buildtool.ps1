# Generates rp/textures/items/buildtool.png (16x16): a blueprint ruler with a
# glowing cyan edge, reads as a builder's tool.
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\items\buildtool.png'
)

Add-Type -AssemblyName System.Drawing

$K = [System.Drawing.Color]::FromArgb(255, 18, 20, 26)
$S = [System.Drawing.Color]::FromArgb(255, 200, 208, 220)
$s = [System.Drawing.Color]::FromArgb(255, 130, 140, 156)
$d = [System.Drawing.Color]::FromArgb(255, 70, 78, 92)
$a = [System.Drawing.Color]::FromArgb(255, 255, 190, 80)
$c = [System.Drawing.Color]::FromArgb(255, 86, 236, 255)

$bmp = New-Object System.Drawing.Bitmap 16, 16
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $bmp.SetPixel($x, $y, $col)
}

# blade of a trowel (wide, flat, pointing up-right)
for ($i = 0; $i -lt 7; $i++) {
  $x = 6 + $i
  $y = 9 - $i
  Px $x $y $K
  Px ($x + 1) $y $s
  Px ($x + 2) $y $S
  Px ($x + 1) ($y - 1) $S
  Px ($x + 2) ($y - 1) $K
}
Px 13 1 $K; Px 14 1 $a; Px 13 2 $K; Px 14 0 $K
# cyan measuring strip
for ($i = 0; $i -lt 4; $i++) { Px (7 + $i) (8 - $i) $c }

# handle (lower-left, wooden)
for ($i = 0; $i -lt 6; $i++) {
  Px (1 + $i) (13 - $i) $K
  Px (2 + $i) (13 - $i) $a
  Px (3 + $i) (13 - $i) $K
}
Px 1 14 $K; Px 2 14 $K

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
