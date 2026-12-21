# Generates rp/textures/items/machinegun.png (16x16 pixel art).
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\items\machinegun.png'
)

Add-Type -AssemblyName System.Drawing

$K = [System.Drawing.Color]::FromArgb(255, 18, 20, 26)
$S = [System.Drawing.Color]::FromArgb(255, 200, 208, 220)
$s = [System.Drawing.Color]::FromArgb(255, 140, 150, 164)
$d = [System.Drawing.Color]::FromArgb(255, 84, 92, 104)
$h = [System.Drawing.Color]::FromArgb(255, 120, 78, 40)
$H = [System.Drawing.Color]::FromArgb(255, 156, 104, 54)
$a = [System.Drawing.Color]::FromArgb(255, 255, 170, 60)
$r = [System.Drawing.Color]::FromArgb(255, 226, 72, 48)

$bmp = New-Object System.Drawing.Bitmap 16, 16
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $bmp.SetPixel($x, $y, $col)
}

# barrel (points right)
for ($x = 6; $x -le 14; $x++) {
  Px $x 4 $K
  Px $x 5 $S
  Px $x 6 $s
  Px $x 7 $K
}
Px 14 3 $K; Px 14 8 $K
# muzzle glow
Px 15 5 $a; Px 15 6 $r

# receiver / body
for ($x = 3; $x -le 8; $x++) {
  for ($y = 3; $y -le 9; $y++) {
    $col = $d
    if ($y -eq 3) { $col = $K }
    if ($y -eq 9) { $col = $K }
    Px $x $y $col
  }
}
for ($x = 4; $x -le 7; $x++) { Px $x 4 $s }
Px 4 6 $a; Px 5 6 $a
Px 3 3 $K; Px 8 3 $K

# magazine
for ($y = 10; $y -le 12; $y++) {
  Px 5 $y $K
  Px 6 $y $d
  Px 7 $y $K
}
Px 5 13 $K; Px 6 13 $K; Px 7 13 $K

# grip
for ($y = 10; $y -le 13; $y++) {
  Px 2 $y $K
  Px 3 $y $h
  Px 4 $y $H
}
Px 2 14 $K; Px 3 14 $K; Px 4 14 $K

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
