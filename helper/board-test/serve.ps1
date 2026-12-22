# SPDX-License-Identifier: GPL-2.0
# Serves the page in "site" at http://localhost:8000/ for the board test,
# to this computer only. Close the window to stop it.
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'site'))
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css'; '.svg' = 'image/svg+xml'; '.json' = 'application/json'; '.woff2' = 'font/woff2'; '.wasm' = 'application/wasm' }
$listener = New-Object Net.HttpListener
$listener.Prefixes.Add('http://localhost:8000/')
try { $listener.Start() } catch { Write-Host "Port 8000: $_"; Read-Host 'Enter'; exit 1 }
Write-Host 'http://localhost:8000/?rockusb=1  Keep this window open during the test.'
while ($true) {
  $c = $listener.GetContext()
  $r = $c.Response
  try {
    $path = [Uri]::UnescapeDataString($c.Request.Url.AbsolutePath)
    if ($path.EndsWith('/')) { $path += 'index.html' }
    $file = [IO.Path]::GetFullPath((Join-Path $root $path.TrimStart('/')))
    if ($file.StartsWith($root + '\') -and [IO.File]::Exists($file)) {
      $type = $types[[IO.Path]::GetExtension($file)]
      if (-not $type) { $type = 'application/octet-stream' }
      $r.ContentType = $type
      $r.Headers.Add('Cache-Control', 'no-cache')
      $in = [IO.File]::OpenRead($file)
      try { $r.ContentLength64 = $in.Length; $in.CopyTo($r.OutputStream) } finally { $in.Close() }
    } else { $r.StatusCode = 404 }
  } catch { Write-Host $_ } finally { try { $r.Close() } catch {} }
}
