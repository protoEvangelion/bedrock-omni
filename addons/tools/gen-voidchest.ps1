# Generates rp/textures/blocks/voidchest.png (16x16): a dark chest with a violet
# vortex on the front. Run with Windows PowerShell.
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\blocks\voidchest.png'
)

Add-Type -AssemblyName System.Drawing

$K  = [System.Drawing.Color]::FromArgb(255, 12, 10, 18)   # outline / void
$b  = [System.Drawing.Color]::FromArgb(255, 46, 38, 66)   # body dark
$B  = [System.Drawing.Color]::FromArgb(255, 62, 52, 90)   # body light
$l  = [System.Drawing.Color]::FromArgb(255, 120, 96, 186) # edge highlight
$v  = [System.Drawing.Color]::FromArgb(255, 168, 108, 255) # vortex bright
$v2 = [System.Drawing.Color]::FromArgb(255, 96, 46, 168)  # vortex mid
$g  = [System.Drawing.Color]::FromArgb(255, 255, 214, 120) # latch

$bmp = New-Object System.Drawing.Bitmap 16, 16
$gfx = [System.Drawing.Graphics]::FromImage($bmp)
$gfx.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $bmp.SetPixel($x, $y, $col)
}

# ---- body ---------------------------------------------------------------
for ($y = 2; $y -le 14; $y++) {
  for ($x = 1; $x -le 14; $x++) {
    $col = $b
    if ($y -le 3) { $col = $B }
    Px $x $y $col
  }
}
# outline
for ($x = 0; $x -le 15; $x++) { Px $x 1 $K; Px $x 15 $K }
for ($y = 1; $y -le 15; $y++) { Px 0 $y $K; Px 15 $y $K }
# lid seam
for ($x = 1; $x -le 14; $x++) { Px $x 5 $K }
for ($x = 1; $x -le 14; $x++) { Px $x 6 $l }

# ---- vortex on the lid --------------------------------------------------
Px 7 2 $v2; Px 8 2 $v2
Px 6 3 $v2; Px 7 3 $v; Px 8 3 $v; Px 9 3 $v2
Px 6 4 $v2; Px 7 4 $v2; Px 8 4 $v2; Px 9 4 $v2

# ---- latch --------------------------------------------------------------
Px 7 7 $g; Px 8 7 $g
Px 7 8 $K; Px 8 8 $K

# ---- front vortex glow --------------------------------------------------
Px 5 10 $v2; Px 10 10 $v2
Px 6 11 $v2; Px 9 11 $v2
Px 7 12 $v; Px 8 12 $v
Px 7 11 $K; Px 8 11 $K

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$gfx.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
