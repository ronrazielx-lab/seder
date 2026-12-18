# Generates the PWA icons (a check mark in a rounded square on deep green) with GDI+.
Add-Type -AssemblyName System.Drawing
$out = Join-Path $PSScriptRoot 'icons'
New-Item -ItemType Directory -Force $out | Out-Null

function Draw-Icon([int]$size, [string]$path, [bool]$maskable) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point 0, 0), (New-Object System.Drawing.Point $size, $size),
    [System.Drawing.Color]::FromArgb(255, 0x3A, 0x95, 0x80), [System.Drawing.Color]::FromArgb(255, 0x1F, 0x5E, 0x50))
  if ($maskable) { $g.FillRectangle($grad, 0, 0, $size, $size) }
  else {
    $r = [int]($size * 0.22)
    $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
    $gp.AddArc(0, 0, 2*$r, 2*$r, 180, 90); $gp.AddArc($size-2*$r, 0, 2*$r, 2*$r, 270, 90)
    $gp.AddArc($size-2*$r, $size-2*$r, 2*$r, 2*$r, 0, 90); $gp.AddArc(0, $size-2*$r, 2*$r, 2*$r, 90, 90); $gp.CloseFigure()
    $g.FillPath($grad, $gp)
  }
  $k = $(if ($maskable) { 0.72 } else { 1.0 })
  $c = $size / 2
  # three stacked lines (a list), the top one checked
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 255, 255, 255)), ([float]($size*0.07*$k))
  $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
  $soft = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(150, 255, 255, 255)), ([float]($size*0.07*$k))
  $soft.StartCap = 'Round'; $soft.EndCap = 'Round'
  $x0 = $c - $size*0.27*$k; $x1 = $c + $size*0.27*$k
  $pts = @((New-Object System.Drawing.PointF ([float]($x0)), ([float]($c - $size*0.20*$k))),
           (New-Object System.Drawing.PointF ([float]($x0 + $size*0.09*$k)), ([float]($c - $size*0.11*$k))),
           (New-Object System.Drawing.PointF ([float]($x0 + $size*0.26*$k)), ([float]($c - $size*0.29*$k))))
  $g.DrawLines($pen, $pts)
  $g.DrawLine($pen, [float]($x0 + $size*0.34*$k), [float]($c - $size*0.17*$k), [float]$x1, [float]($c - $size*0.17*$k))
  $g.DrawLine($soft, [float]$x0, [float]($c + $size*0.05*$k), [float]$x1, [float]($c + $size*0.05*$k))
  $g.DrawLine($soft, [float]$x0, [float]($c + $size*0.23*$k), [float]($x1 - $size*0.16*$k), [float]($c + $size*0.23*$k))
  $g.Dispose()
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output "wrote $path"
}

Draw-Icon 192 (Join-Path $out 'icon-192.png') $false
Draw-Icon 512 (Join-Path $out 'icon-512.png') $false
Draw-Icon 512 (Join-Path $out 'icon-maskable-512.png') $true
Draw-Icon 180 (Join-Path $out 'apple-touch-icon.png') $false
