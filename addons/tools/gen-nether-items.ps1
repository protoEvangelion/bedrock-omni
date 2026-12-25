# Generates icons for the golden dandelion and gilded nether helmet.
param(
  [string]$Dir = 'C:\Users\jaycg\dev\addons\utils\rp\textures\items'
)
Add-Type -AssemblyName System.Drawing

function New-Icon($path, [scriptblock]$draw) {
  $bmp = New-Object System.Drawing.Bitmap 16, 16
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))
  $sb = [scriptblock]::Create("function Px([int]`$x, [int]`$y, `$col) { if (`$x -lt 0 -or `$y -lt 0 -or `$x -gt 15 -or `$y -gt 15) { return }; `$bmp.SetPixel(`$x, `$y, `$col) }`n" + $draw.ToString())
  . $sb
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
  Write-Output ("wrote " + $path)
}

$gold = [System.Drawing.Color]::FromArgb(255, 250, 206, 70)
$goldHi = [System.Drawing.Color]::FromArgb(255, 255, 240, 170)
$goldDk = [System.Drawing.Color]::FromArgb(255, 178, 132, 24)
$green = [System.Drawing.Color]::FromArgb(255, 86, 150, 60)
$K = [System.Drawing.Color]::FromArgb(255, 24, 22, 18)

# golden dandelion: golden petals on a green stem
New-Icon "$Dir\goldendandelion.png" {
  Px 7 13 $green; Px 8 13 $green; Px 7 12 $green; Px 8 12 $green; Px 6 11 $green; Px 9 11 $green
  Px 8 14 $green; Px 8 10 $green
  for ($y = 4; $y -le 8; $y++) { for ($x = 5; $x -le 10; $x++) { Px $x $y $gold } }
  Px 7 5 $goldHi; Px 8 5 $goldHi; Px 7 6 $goldHi; Px 8 6 $goldHi; Px 7 7 $goldDk; Px 8 7 $goldDk
  Px 4 5 $gold; Px 11 5 $gold; Px 4 7 $gold; Px 11 7 $gold; Px 6 3 $gold; Px 9 3 $gold; Px 7 2 $gold; Px 8 2 $gold
  Px 6 9 $goldDk; Px 9 9 $goldDk
}

# gilded nether helmet: gold helmet with dark brim
New-Icon "$Dir\netherhelmet.png" {
  for ($y = 3; $y -le 9; $y++) { for ($x = 3; $x -le 12; $x++) { Px $x $y $gold } }
  for ($x = 3; $x -le 12; $x++) { Px $x 3 $K }
  for ($y = 4; $y -le 8; $y++) { Px 2 $y $K; Px 13 $y $K }
  for ($x = 2; $x -le 13; $x++) { Px $x 9 $goldDk }
  for ($x = 4; $x -le 6; $x++) { Px $x 10 $K }
  for ($x = 9; $x -le 11; $x++) { Px $x 10 $K }
  Px 5 5 $goldHi; Px 6 5 $goldHi; Px 10 5 $goldHi; Px 11 5 $goldHi
  Px 4 7 $goldDk; Px 11 7 $goldDk
}
