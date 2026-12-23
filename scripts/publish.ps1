# Build the single-file, self-contained Windows app into dist\Spoof.exe
# The Node engine (src + playwright-core + node.exe) is zipped and embedded in the exe,
# so users only need Google Chrome.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    Get-Process Spoof -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.Id -Force }

    if (-not (Test-Path "node_modules\playwright-core")) {
        Write-Host "Installing dependencies..."
        npm install
    }

    $payloadDir = Join-Path $root "app\Spoof\payload"
    $stage = Join-Path $payloadDir "stage"
    if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
    New-Item -ItemType Directory -Force $stage | Out-Null

    Copy-Item -Recurse "src" "$stage\src"
    New-Item -ItemType Directory -Force "$stage\node_modules" | Out-Null
    Copy-Item -Recurse "node_modules\playwright-core" "$stage\node_modules\playwright-core"

    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if ($node) {
        Copy-Item $node "$stage\node.exe"
    } else {
        Write-Host "WARN: node.exe not found on PATH; the app will fall back to system node."
    }

    $zip = Join-Path $payloadDir "engine.zip"
    if (Test-Path $zip) { Remove-Item $zip -Force }
    Compress-Archive -Path "$stage\*" -DestinationPath $zip -CompressionLevel Optimal
    Remove-Item -Recurse -Force $stage
    Write-Host ("Engine payload: " + [math]::Round((Get-Item $zip).Length / 1MB, 1) + " MB")

    dotnet publish "app\Spoof\Spoof.csproj" -c Release -r win-x64 --self-contained true `
        -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true `
        -p:EnableCompressionInSingleFile=true -o "dist"

    Remove-Item -Recurse -Force $payloadDir
    Write-Host "Built dist\Spoof.exe"
} finally {
    Pop-Location
}
