# A flat eight-sided lens with a central four-point discovery mark.
# The toolbar uses a neutral gray so the silhouette works on both backgrounds.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$outer = 'M10 1 L22 1 L31 10 L31 22 L22 31 L10 31 L1 22 L1 10 Z'
$center = 'M16 9 L18 14 L23 16 L18 18 L16 23 L14 18 L9 16 L14 14 Z'
$path = "$outer M16 6 A10 10 0 1 0 16 26 A10 10 0 1 0 16 6 Z $center"
$svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="' + $path + '"/></svg>'
$svg | Set-Content -Encoding ascii -LiteralPath (Join-Path $root 'assets/logo.svg')
$svg | Set-Content -Encoding ascii -LiteralPath (Join-Path $root 'icons/mark.svg')

function Get-OctoPolygon([string]$data) {
    $numbers = [regex]::Matches($data, '\d+')
    for ($i = 0; $i -lt $numbers.Count; $i += 2) {
        [System.Drawing.PointF]::new([float]$numbers[$i].Value, [float]$numbers[$i+1].Value)
    }
}
$geometry = [System.Drawing.Drawing2D.GraphicsPath]::new()
$geometry.AddPolygon([System.Drawing.PointF[]](Get-OctoPolygon $outer))
$geometry.AddEllipse(6, 6, 20, 20)
$geometry.AddPolygon([System.Drawing.PointF[]](Get-OctoPolygon $center))
$brush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(116,116,116))
foreach ($size in 16,32,48,128,512) {
    $image = [System.Drawing.Bitmap]::new($size, $size)
    $graphics = [System.Drawing.Graphics]::FromImage($image)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $graphics.ScaleTransform($size / 32.0, $size / 32.0)
    $graphics.FillPath($brush,$geometry)
    $graphics.Dispose()
    $image.Save((Join-Path $root "icons/icon-$size.png"),[System.Drawing.Imaging.ImageFormat]::Png)
    $image.Dispose()
}
$brush.Dispose()
$geometry.Dispose()
Copy-Item -LiteralPath (Join-Path $root 'icons/icon-128.png') -Destination (Join-Path $root 'store/assets/store-icon-128.png')
