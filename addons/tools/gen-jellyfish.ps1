# Generates rp/textures/entity/jellyfish.png (16x16): pink dome on top, pale
# tentacles underneath. UV layout matches geometry.jellyfish (body 0,0 8x5;
# tentacles at 0,8).
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\entity\jellyfish.png'
)

Add-Type -AssemblyName System.Drawing

$p = [System.Drawing.Color]::FromArgb(255, 236, 128, 196)
$P = [System.Drawing.Color]::FromArgb(255, 255, 196, 230)
$d = [System.Drawing.Color]::FromArgb(255, 176, 82, 148)
$t = [System.Drawing.Color]::FromArgb(255, 255, 170, 220)

$bmp = New-Object System.Drawing.Bitmap 16, 16
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $bmp.SetPixel($x, $y, $col)
}

# dome face (0,0 .. 7,4)
for ($y = 0; $y -le 4; $y++) {
  for ($x = 0; $x -le 7; $x++) {
    $col = $p
    if ($y -eq 0) { $col = $P }
    if ($y -eq 4) { $col = $d }
    Px $x $y $col
  }
}
# spots on the dome
Px 2 2 $P; Px 5 3 $P; Px 3 1 $P
# tentacle strip (0,8 .. 3,15)
for ($y = 8; $y -le 15; $y++) {
  for ($x = 0; $x -le 3; $x++) {
    $col = $t
    if ($x -eq 3) { $col = $p }
    Px $x $y $col
  }
}

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
