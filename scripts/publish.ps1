# Build the single-file Windows desktop app into dist\Spoof.exe
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    Get-Process Spoof -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.Id -Force }
    dotnet publish "app\Spoof\Spoof.csproj" -c Release -r win-x64 --self-contained true `
        -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true `
        -p:EnableCompressionInSingleFile=true -o "dist"
    Write-Host "Built dist\Spoof.exe"
} finally {
    Pop-Location
}
