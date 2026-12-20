# Generates rp/textures/items/omnitool.png (16x16 pixel art).
# Windows PowerShell only (System.Drawing); keeps the icon reproducible and
# diffable as code instead of a binary blob edited by hand.
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utilities\rp\textures\items\omnitool.png'
)

Add-Type -AssemblyName System.Drawing

$K = [System.Drawing.Color]::FromArgb(255, 20, 22, 28)      # outline
$S = [System.Drawing.Color]::FromArgb(255, 195, 204, 216)   # steel light
$s = [System.Drawing.Color]::FromArgb(255, 139, 149, 164)   # steel
$d = [System.Drawing.Color]::FromArgb(255, 90, 99, 113)     # steel dark
$h = [System.Drawing.Color]::FromArgb(255, 138, 90, 43)     # wood
$H = [System.Drawing.Color]::FromArgb(255, 169, 113, 54)    # wood light
$c = [System.Drawing.Color]::FromArgb(255, 86, 236, 255)    # cyan glow
$c2 = [System.Drawing.Color]::FromArgb(255, 26, 132, 158)   # cyan dark

$bmp = New-Object System.Drawing.Bitmap 16, 16
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $bmp.SetPixel($x, $y, $col)
}

# ---- handle ---------------------------------------------------------------
for ($y = 4; $y -le 13; $y++) {
  Px 7 $y $h
  Px 8 $y $H
  Px 6 $y $K
  Px 9 $y $K
}

# ---- pick blade across the top -------------------------------------------
for ($x = 2; $x -le 13; $x++) {
  Px $x 1 $K
  Px $x 2 $S
  Px $x 3 $s
}
for ($y = 2; $y -le 3; $y++) { Px 1 $y $K; Px 14 $y $K }
Px 1 3 $d
Px 14 3 $d
Px 0 3 $K
Px 15 3 $K
# cyan core where the blade meets the shaft
Px 7 2 $c2
Px 8 2 $c

# ---- axe blade on the right ---------------------------------------------
Px 10 5 $K; Px 11 5 $S; Px 12 5 $K
Px 10 6 $s; Px 11 6 $S; Px 12 6 $S; Px 13 6 $K
Px 10 7 $s; Px 11 7 $s; Px 12 7 $K
Px 10 8 $K; Px 11 8 $K

# ---- shovel scoop at the bottom -----------------------------------------
for ($x = 5; $x -le 10; $x++) { Px $x 12 $K }
for ($x = 5; $x -le 10; $x++) { Px $x 13 $s }
Px 5 13 $K; Px 10 13 $K
for ($x = 6; $x -le 9; $x++) { Px $x 14 $K }
Px 6 13 $S; Px 7 13 $S

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
