# Rebuild the application icon using only Windows' built-in drawing library.
Add-Type -AssemblyName System.Drawing
$assetDirectory = $PSScriptRoot
$frames = [System.Collections.Generic.List[byte[]]]::new()
$sizes = @(16, 20, 24, 32, 40, 48, 64, 128, 256)
foreach ($size in $sizes) {
    $bitmap = [System.Drawing.Bitmap]::new(1024,1024)
    $g = [System.Drawing.Graphics]::FromImage($bitmap)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.ScaleTransform(4,4)
    $tile = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $tile.AddArc(8,8,88,88,180,90); $tile.AddArc(160,8,88,88,270,90)
    $tile.AddArc(160,160,88,88,0,90); $tile.AddArc(8,160,88,88,90,90); $tile.CloseFigure()
    $background = [System.Drawing.Drawing2D.LinearGradientBrush]::new([System.Drawing.Point]::new(24,16),[System.Drawing.Point]::new(220,244),[System.Drawing.ColorTranslator]::FromHtml('#252D45'),[System.Drawing.ColorTranslator]::FromHtml('#0F111A'))
    $g.FillPath($background,$tile)
    $play = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $play.AddBezier(91,75,86,72,80,75,80,82)
    $play.AddLine(80,82,80,178)
    $play.AddBezier(80,178,80,185,86,188,92,184)
    $play.AddLine(92,184,168,138)
    $play.AddBezier(168,138,175,134,175,126,168,122)
    $play.AddLine(168,122,91,75); $play.CloseFigure()
    $cyan = [System.Drawing.Drawing2D.LinearGradientBrush]::new([System.Drawing.Point]::new(80,80),[System.Drawing.Point]::new(170,185),[System.Drawing.ColorTranslator]::FromHtml('#5CFFF1'),[System.Drawing.ColorTranslator]::FromHtml('#00B8EE'))
    $g.FillPath($cyan,$play)
    $pen = [System.Drawing.Pen]::new([System.Drawing.ColorTranslator]::FromHtml('#00F2FE'),12)
    $pen.StartCap = $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawArc($pen,57,57,142,142,-54,108)
    $small = [System.Drawing.Bitmap]::new($size,$size)
    $sg = [System.Drawing.Graphics]::FromImage($small)
    $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $sg.DrawImage($bitmap,0,0,$size,$size)
    $memory = [System.IO.MemoryStream]::new()
    $small.Save($memory,[System.Drawing.Imaging.ImageFormat]::Png)
    $frames.Add($memory.ToArray())
    if ($size -eq 256) { $small.Save((Join-Path $assetDirectory 'stream-icon.png'),[System.Drawing.Imaging.ImageFormat]::Png) }
    $memory.Dispose(); $sg.Dispose(); $small.Dispose(); $pen.Dispose(); $cyan.Dispose(); $play.Dispose(); $background.Dispose(); $tile.Dispose(); $g.Dispose(); $bitmap.Dispose()
}
$file = [System.IO.File]::Create((Join-Path $assetDirectory 'stream.ico'))
$writer = [System.IO.BinaryWriter]::new($file)
$writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i=0; $i -lt $sizes.Count; $i++) {
    $dimension = if ($sizes[$i] -eq 256) { 0 } else { $sizes[$i] }
    $writer.Write([byte]$dimension); $writer.Write([byte]$dimension)
    $writer.Write([byte]0); $writer.Write([byte]0); $writer.Write([uint16]1); $writer.Write([uint16]32)
    $writer.Write([uint32]$frames[$i].Length); $writer.Write([uint32]$offset)
    $offset += $frames[$i].Length
}
foreach ($frame in $frames) { $writer.Write($frame) }
$writer.Dispose()
