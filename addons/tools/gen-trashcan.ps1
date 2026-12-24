# Generates the trash can entity texture and the item icon.
param(
  [string]$EntityOut = 'C:\Users\jaycg\dev\addons\utils\rp\textures\entity\trashcan.png',
  [string]$IconOut = 'C:\Users\jaycg\dev\addons\utils\rp\textures\items\trashcan.png'
)

Add-Type -AssemblyName System.Drawing

function New-Canvas {
  $bmp = New-Object System.Drawing.Bitmap 16, 16
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))
  return @{ bmp = $bmp; g = $g }
}

$K = [System.Drawing.Color]::FromArgb(255, 16, 16, 22)
$m = [System.Drawing.Color]::FromArgb(255, 78, 82, 96)
$M = [System.Drawing.Color]::FromArgb(255, 128, 134, 152)
$d = [System.Drawing.Color]::FromArgb(255, 48, 50, 62)
$v = [System.Drawing.Color]::FromArgb(255, 168, 108, 255)
$V = [System.Drawing.Color]::FromArgb(255, 220, 180, 255)

# ---------------- entity texture (metal bin with a violet band) -------------
$c = New-Canvas
for ($y = 0; $y -le 15; $y++) {
  for ($x = 0; $x -le 15; $x++) {
    $col = $m
    if ($y -ge 6 -and $y -le 8) { $col = $v }        # violet band
    if ($y -eq 0 -or $y -eq 15) { $col = $K }         # rim shading
    if ($y -eq 13 -or $y -eq 14) { $col = $d }        # base shadow
    $c.bmp.SetPixel($x, $y, $col)
  }
}
for ($x = 0; $x -le 15; $x++) { $c.bmp.SetPixel($x, 3, $M) }
$c.bmp.Save($EntityOut, [System.Drawing.Imaging.ImageFormat]::Png)
$c.g.Dispose(); $c.bmp.Dispose()

# ---------------- item icon (little bin, violet glow) ----------------------
$i = New-Canvas
function Px([int]$x, [int]$y, $col) {
  if ($x -lt 0 -or $y -lt 0 -or $x -gt 15 -or $y -gt 15) { return }
  $i.bmp.SetPixel($x, $y, $col)
}
# lid
for ($x = 3; $x -le 12; $x++) { Px $x 2 $K; Px $x 3 $M }
Px 7 1 $K; Px 8 1 $K; Px 7 0 $M; Px 8 0 $M
# body
for ($y = 4; $y -le 14; $y++) {
  Px 3 $y $K; Px 12 $y $K
  for ($x = 4; $x -le 11; $x++) {
    $col = $m
    if ($y -eq 8 -or $y -eq 9) { $col = $v }
    Px $x $y $col
  }
}
for ($x = 4; $x -le 11; $x++) { Px $x 15 $K }
Px 5 5 $M; Px 5 6 $M; Px 5 7 $M
Px 7 8 $V; Px 8 8 $V
$i.bmp.Save($IconOut, [System.Drawing.Imaging.ImageFormat]::Png)
$i.g.Dispose(); $i.bmp.Dispose()

Write-Output ("wrote " + $EntityOut + " and " + $IconOut)
