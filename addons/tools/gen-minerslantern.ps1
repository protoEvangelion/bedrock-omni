# Generates rp/textures/items/minerslantern.png (16x16): a small brass lantern
# with an amber core.
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\items\minerslantern.png'
)

Add-Type -AssemblyName System.Drawing

$K = [System.Drawing.Color]::FromArgb(255, 18, 16, 14)
$b = [System.Drawing.Color]::FromArgb(255, 118, 92, 52)     # brass dark
$B = [System.Drawing.Color]::FromArgb(255, 176, 140, 78)    # brass light
$g = [System.Drawing.Color]::FromArgb(255, 214, 226, 236)  # glass
$a = [System.Drawing.Color]::FromArgb(255, 255, 186, 70)   # flame
$A = [System.Drawing.Color]::FromArgb(255, 255, 236, 170)  # flame core

$bmp = New-Object System.Drawing.Bitmap 16, 16
$gfx = [System.Drawing.Graphics]::FromImage($bmp)
$gfx.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $bmp.SetPixel($x, $y, $col)
}

# handle hoop
Px 7 1 $K; Px 8 1 $K
Px 6 2 $K; Px 9 2 $K
Px 6 3 $B; Px 9 3 $b

# top cap
for ($x = 5; $x -le 10; $x++) { Px $x 4 $K }
for ($x = 5; $x -le 10; $x++) { Px $x 5 $B }
Px 5 5 $b; Px 10 5 $b

# glass body with flame
for ($y = 6; $y -le 10; $y++) {
  Px 5 $y $K
  Px 10 $y $K
  for ($x = 6; $x -le 9; $x++) { Px $x $y $g }
}
Px 7 7 $a; Px 8 7 $a
Px 7 8 $A; Px 8 8 $A
Px 7 9 $a; Px 8 9 $a
Px 6 8 $a; Px 9 8 $a

# base
for ($x = 4; $x -le 11; $x++) { Px $x 11 $K }
for ($x = 4; $x -le 11; $x++) { Px $x 12 $b }
for ($x = 5; $x -le 10; $x++) { Px $x 13 $K }
Px 6 12 $B; Px 7 12 $B

# little glow sparks
Px 4 7 $a
Px 11 6 $a
Px 12 9 $a
Px 3 10 $a

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$gfx.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
