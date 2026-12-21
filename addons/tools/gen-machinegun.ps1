# Generates rp/textures/items/machinegun.png (16x16): rifle drawn diagonally like
# a vanilla tool, so it reads correctly when held in hand.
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

# ---- barrel: diagonal from lower-left to upper-right --------------------
for ($i = 0; $i -lt 9; $i++) {
  $x = 5 + $i
  $y = 11 - $i
  Px $x $y $K
  Px ($x + 1) $y $s
  Px $x ($y - 1) $S
  Px ($x + 1) ($y - 1) $K
}
# muzzle glow at the tip
Px 14 1 $a
Px 15 1 $r
Px 14 0 $K
Px 15 0 $K

# ---- receiver, offset below the barrel line ----------------------------
for ($i = 0; $i -lt 4; $i++) {
  $x = 4 + $i
  $y = 11 - $i
  Px $x ($y + 1) $K
  Px ($x + 1) ($y + 1) $d
  Px ($x + 2) ($y + 1) $K
  Px ($x + 1) ($y + 2) $d
  Px ($x + 2) ($y + 2) $K
}
# amber sight dot
Px 7 8 $a

# ---- magazine ----------------------------------------------------------
for ($i = 0; $i -lt 3; $i++) {
  Px (5 + $i) (12 - $i) $K
  Px (6 + $i) (13 - $i) $d
  Px (7 + $i) (14 - $i) $K
}

# ---- grip at the lower-left -------------------------------------------
for ($i = 0; $i -lt 4; $i++) {
  Px ($i + 1) (13 - $i) $K
  Px ($i + 2) (13 - $i) $h
  Px ($i + 3) (13 - $i) $H
  Px ($i + 4) (13 - $i) $K
}

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
