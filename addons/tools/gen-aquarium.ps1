# Generates rp/textures/items/aquarium.png (16x16): a little glass tank with
# blue water and a pink jellyfish.
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\items\aquarium.png'
)

Add-Type -AssemblyName System.Drawing

$K = [System.Drawing.Color]::FromArgb(255, 18, 22, 28)
$G = [System.Drawing.Color]::FromArgb(255, 208, 232, 240)  # glass highlight
$w = [System.Drawing.Color]::FromArgb(255, 46, 120, 186)   # water dark
$W = [System.Drawing.Color]::FromArgb(255, 86, 176, 226)   # water light
$p = [System.Drawing.Color]::FromArgb(255, 236, 128, 196)  # jelly pink
$P = [System.Drawing.Color]::FromArgb(255, 255, 196, 230)  # jelly light

$bmp = New-Object System.Drawing.Bitmap 16, 16
$gfx = [System.Drawing.Graphics]::FromImage($bmp)
$gfx.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $bmp.SetPixel($x, $y, $col)
}

# tank fill
for ($y = 3; $y -le 12; $y++) {
  for ($x = 2; $x -le 13; $x++) {
    $col = if ($y -le 5) { $W } else { $w }
    Px $x $y $col
  }
}
# glass frame
for ($x = 1; $x -le 14; $x++) { Px $x 2 $K; Px $x 13 $K }
for ($y = 2; $y -le 13; $y++) { Px 1 $y $K; Px 14 $y $K }
for ($x = 2; $x -le 13; $x++) { Px $x 3 $G }
for ($y = 4; $y -le 11; $y++) { Px 2 $y $G }

# jellyfish: dome + tentacles
Px 7 6 $p; Px 8 6 $p; Px 9 6 $p
Px 6 7 $p; Px 7 7 $P; Px 8 7 $P; Px 9 7 $p; Px 10 7 $p
Px 6 8 $p; Px 7 8 $p; Px 8 8 $p; Px 9 8 $p; Px 10 8 $p
Px 7 9 $p; Px 9 9 $p; Px 8 10 $p
Px 7 11 $p; Px 9 11 $p

# bubbles
Px 4 5 $G; Px 12 7 $G; Px 11 10 $G; Px 4 10 $G

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$gfx.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
