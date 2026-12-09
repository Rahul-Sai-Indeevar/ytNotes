#requires -Version 5.1
# Generates the extension icons from code so the repository has reproducible
# raster assets without a native image dependency. Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File tools/make-icons.ps1

Add-Type -AssemblyName System.Drawing

$sizes = @(16, 32, 48, 128)
$outDir = Join-Path $PSScriptRoot '..\src\assets\icons'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

foreach ($size in $sizes) {
    $bitmap = New-Object System.Drawing.Bitmap($size, $size)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.Clear([System.Drawing.Color]::Transparent)

    $scale = $size / 128.0

    # Rounded dark tile.
    $tile = New-Object System.Drawing.Drawing2D.GraphicsPath
    $margin = [Math]::Max(1, [int](6 * $scale))
    $radius = [Math]::Max(2, [int](24 * $scale))
    $w = $size - (2 * $margin)
    $h = $size - (2 * $margin)
    $tile.AddArc($margin, $margin, $radius, $radius, 180, 90)
    $tile.AddArc($margin + $w - $radius, $margin, $radius, $radius, 270, 90)
    $tile.AddArc($margin + $w - $radius, $margin + $h - $radius, $radius, $radius, 0, 90)
    $tile.AddArc($margin, $margin + $h - $radius, $radius, $radius, 90, 90)
    $tile.CloseFigure()

    $tileBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 21, 23, 28))
    $graphics.FillPath($tileBrush, $tile)

    # Play triangle.
    $accent = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 226, 60, 51))
    $points = @(
        (New-Object System.Drawing.PointF([float](24 * $scale), [float](30 * $scale))),
        (New-Object System.Drawing.PointF([float](24 * $scale), [float](82 * $scale))),
        (New-Object System.Drawing.PointF([float](58 * $scale), [float](56 * $scale)))
    )
    $graphics.FillPolygon($accent, $points)

    # Note lines.
    $linePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(235, 245, 245, 245), [Math]::Max(1, 4 * $scale))
    $linePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $linePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    foreach ($y in @(44, 56, 68)) {
        $graphics.DrawLine($linePen, [float](66 * $scale), [float]($y * $scale), [float](98 * $scale), [float]($y * $scale))
    }

    $path = Join-Path $outDir ("{0}.png" -f $size)
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)

    $linePen.Dispose()
    $accent.Dispose()
    $tileBrush.Dispose()
    $tile.Dispose()
    $graphics.Dispose()
    $bitmap.Dispose()
    Write-Output "wrote $path"
}
