# RepoKin store artwork

The five 1280 × 800 PNGs show the running 2.0.0 extension on a public GitHub repository and in Research. The analysis examples use Zustand and Jotai. The graph also includes related public projects saved in the test profile.

Use store-icon-128.png for Chrome. The package also contains the same monochrome mark at 512 pixels for Microsoft Edge. The promotional tiles come from [promo.html](../promo.html), rendered at 440 × 280 and 1400 × 560.

To refresh the artwork, capture the repository, health report, weighted results, graph and command palette in a test profile. Save those PNGs with the names kin-discovery, kin-overview, kin-results, kin-connections and kin-commands. Save the tiles as kin-small.png and kin-large.png. Run the following from the project root to validate and copy the images.

~~~powershell
./scripts/generate-store-assets.ps1 -CaptureDirectory path/to/captures
~~~

See [store copy and review instructions](../CHROME-WEB-STORE-LISTING.md).
