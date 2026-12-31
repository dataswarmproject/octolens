param(
  [Parameter(Mandatory=$true)][string]$CaptureDirectory,
  [string]$ProjectRoot = (Split-Path -Parent $PSScriptRoot)
)
# Import full, unmodified screenshots and the rendered promotional tiles.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$target = Join-Path $ProjectRoot 'store\assets'
New-Item -ItemType Directory -Force -Path $target | Out-Null
function Copy-ListingImage([string]$InputFile, [string]$Name, [int]$Width, [int]$Height) {
  $image = [System.Drawing.Image]::FromFile((Resolve-Path -LiteralPath $InputFile).Path)
  try {
    if ($image.Width -ne $Width -or $image.Height -ne $Height) {
      throw "Unexpected image size for $Name"
    }
  } finally {
    $image.Dispose()
  }
  Copy-Item -LiteralPath $InputFile -Destination (Join-Path $target $Name)
}
Copy-ListingImage (Join-Path $ProjectRoot 'icons\icon-128.png') 'store-icon-128.png' 128 128
Copy-ListingImage (Join-Path $CaptureDirectory 'kin-discovery.png') 'screenshot-01-discovery.png' 1280 800
Copy-ListingImage (Join-Path $CaptureDirectory 'kin-overview.png') 'screenshot-02-workspace.png' 1280 800
Copy-ListingImage (Join-Path $CaptureDirectory 'kin-results.png') 'screenshot-03-comparison.png' 1280 800
Copy-ListingImage (Join-Path $CaptureDirectory 'kin-connections.png') 'screenshot-04-graph.png' 1280 800
Copy-ListingImage (Join-Path $CaptureDirectory 'kin-commands.png') 'screenshot-05-commands.png' 1280 800
Copy-ListingImage (Join-Path $CaptureDirectory 'kin-small.png') 'promo-small-440x280.png' 440 280
Copy-ListingImage (Join-Path $CaptureDirectory 'kin-large.png') 'promo-marquee-1400x560.png' 1400 560
