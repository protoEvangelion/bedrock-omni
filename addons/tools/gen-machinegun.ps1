# Generates rp/textures/items/machinegun.png (16x16): a chunky SMG silhouette -
# stock on the left, receiver in the middle, barrel and muzzle on the right,
# magazine and grip hanging below, sight on top. Reads as a gun, not a blade.
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\items\machinegun.png'
)

Add-Type -AssemblyName System.Drawing

$K = [System.Drawing.Color]::FromArgb(255, 16, 18, 24)      # outline
$S = [System.Drawing.Color]::FromArgb(255, 208, 216, 228)   # steel highlight
$s = [System.Drawing.Color]::FromArgb(255, 140, 150, 168)   # steel mid
$d = [System.Drawing.Color]::FromArgb(255, 74, 82, 98)      # steel dark
$w = [System.Drawing.Color]::FromArgb(255, 96, 60, 34)      # wood dark
$W = [System.Drawing.Color]::FromArgb(255, 140, 92, 48)     # wood light
$a = [System.Drawing.Color]::FromArgb(255, 255, 176, 64)    # amber
$c = [System.Drawing.Color]::FromArgb(255, 86, 236, 255)    # cyan core

$bmp = New-Object System.Drawing.Bitmap 16, 16
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $bmp.SetPixel($x, $y, $col)
}

function Box([int]$x, [int]$y, [int]$wdt, [int]$hgt, $fill, $outline) {
  for ($i = $x; $i -lt $x + $wdt; $i++) {
    for ($j = $y; $j -lt $y + $hgt; $j++) { Px $i $j $fill }
  }
  for ($i = $x; $i -lt $x + $wdt; $i++) { Px $i $y $outline; Px $i ($y + $hgt - 1) $outline }
  for ($j = $y; $j -lt $y + $hgt; $j++) { Px $x $j $outline; Px ($x + $wdt - 1) $j $outline }
}

# ---- stock (left, angled down) -----------------------------------------
Box 0 7 3 4 $w $K
Px 1 11 $K; Px 2 11 $K
Px 1 8 $W

# ---- receiver ----------------------------------------------------------
Box 3 5 7 6 $d $K
for ($i = 4; $i -le 8; $i++) { Px $i 6 $s }
for ($i = 4; $i -le 8; $i++) { Px $i 9 $c }   # glow strip along the body
Px 6 7 $a
Px 7 7 $a

# ---- sight on top ------------------------------------------------------
Px 6 4 $K; Px 6 3 $S
Px 7 4 $K

# ---- barrel + muzzle brake --------------------------------------------
Box 10 6 4 2 $s $K
Px 13 6 $K; Px 13 7 $K
Px 14 6 $a; Px 14 7 $a

# ---- magazine (angled forward) ----------------------------------------
Box 7 11 3 4 $d $K
Px 9 12 $s
Px 8 13 $a

# ---- grip --------------------------------------------------------------
Box 4 11 2 4 $w $K
Px 4 12 $W

# ---- trigger guard -----------------------------------------------------
Px 6 11 $K
Px 6 12 $K

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
