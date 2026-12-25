# Generates rp/textures/entity/lumberjack.png (64x64 classic skin layout) - a
# simple plaid-shirt lumberjack: brown hair/beard, red-black plaid shirt,
# blue jeans. Coarse on purpose; it only needs to read as a lumberjack.
param(
  [string]$Out = 'C:\Users\jaycg\dev\addons\utils\rp\textures\entity\lumberjack.png'
)

Add-Type -AssemblyName System.Drawing

$skin  = [System.Drawing.Color]::FromArgb(255, 224, 172, 132)
$hair  = [System.Drawing.Color]::FromArgb(255, 74, 46, 26)
$beard = [System.Drawing.Color]::FromArgb(255, 96, 62, 38)
$plaid = [System.Drawing.Color]::FromArgb(255, 168, 34, 34)
$plaid2 = [System.Drawing.Color]::FromArgb(255, 92, 22, 22)
$jeans = [System.Drawing.Color]::FromArgb(255, 54, 76, 122)
$belt  = [System.Drawing.Color]::FromArgb(255, 42, 30, 20)
$boot  = [System.Drawing.Color]::FromArgb(255, 58, 40, 24)
$clear = [System.Drawing.Color]::FromArgb(0, 0, 0, 0)

$bmp = New-Object System.Drawing.Bitmap 64, 64
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear($clear)

function Fill([int]$x, [int]$y, [int]$w, [int]$h, $col) {
  $brush = New-Object System.Drawing.SolidBrush $col
  $g.FillRectangle($brush, $x, $y, $w, $h)
  $brush.Dispose()
}

function Plaid([int]$x, [int]$y, [int]$w, [int]$h) {
  Fill $x $y $w $h $plaid
  for ($i = 0; $i -lt $h; $i += 3) { Fill $x ($y + $i) $w 1 $plaid2 }
  for ($i = 0; $i -lt $w; $i += 3) { Fill ($x + $i) $y 1 $h $plaid2 }
}

# head: hair top/back, face, beard
Fill 8 0 8 8 $hair          # top
Fill 8 8 8 8 $skin          # front
Fill 8 0 8 2 $hair          # hairline
Fill 8 13 8 3 $beard        # beard on chin
Fill 10 10 2 1 $hair        # eyes/hair blocks

# body (front 8x12 at 20,20) plaid
Plaid 20 20 8 12
Fill 20 30 8 2 $belt

# arms (front pieces)
Plaid 44 20 4 6
Fill 44 26 4 6 $skin       # rolled sleeves
Plaid 36 52 4 6
Fill 36 58 4 6 $skin

# legs
Fill 4 20 4 12 $jeans
Fill 4 30 4 2 $boot
Fill 8 20 4 12 $jeans
Fill 8 30 4 2 $boot

# back faces a bit darker
Fill 32 8 8 8 $hair
Plaid 32 20 8 12
Fill 20 52 4 12 $jeans
Fill 24 52 4 12 $jeans

$dir = Split-Path -Parent $Out
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("wrote " + $Out + " (" + (Get-Item $Out).Length + " bytes)")
