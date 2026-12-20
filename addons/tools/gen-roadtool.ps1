# Generates rp/textures/items/roadtool.png (16x16 pixel art): a paving trowel.
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utilities\rp\textures\items\roadtool.png'
)

Add-Type -AssemblyName System.Drawing

$K = [System.Drawing.Color]::FromArgb(255, 20, 22, 28)
$S = [System.Drawing.Color]::FromArgb(255, 205, 210, 218)   # light stone
$s = [System.Drawing.Color]::FromArgb(255, 150, 156, 166)   # mid stone
$d = [System.Drawing.Color]::FromArgb(255, 96, 102, 112)    # dark stone
$h = [System.Drawing.Color]::FromArgb(255, 138, 90, 43)     # wood
$H = [System.Drawing.Color]::FromArgb(255, 169, 113, 54)    # wood light
$a = [System.Drawing.Color]::FromArgb(255, 255, 196, 74)    # amber stripe

$bmp = New-Object System.Drawing.Bitmap 16, 16
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $bmp.SetPixel($x, $y, $col)
}

# ---- handle, running diagonally from bottom-left to the head -------------
for ($i = 0; $i -lt 9; $i++) {
  Px (1 + $i) (14 - $i) $h
  Px (2 + $i) (14 - $i) $H
  Px $i (14 - $i) $K
  Px (3 + $i) (14 - $i) $K
}

# ---- paving head across the top -----------------------------------------
for ($x = 5; $x -le 14; $x++) {
  Px $x 1 $K
  Px $x 2 $S
  Px $x 3 $s
  Px $x 4 $K
}
Px 4 2 $K
Px 15 2 $K
Px 4 3 $d
Px 15 3 $d
# amber guide stripe down the middle of the head
Px 9 2 $a
Px 10 2 $a
Px 9 3 $d
Px 10 3 $d

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
