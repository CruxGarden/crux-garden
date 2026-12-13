$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$target = Join-Path $env:RUNNER_TEMP 'Home test install'
$compiler = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Inno Setup 6\ISCC.exe'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\garden.crux.Home_is1'
$marker = Join-Path $env:LOCALAPPDATA 'Home-test-marker'
$version = (Get-Content build/VERSION -Raw).Trim()
$flags = @()
if ($env:HOME_CHANNEL -eq 'preview') {
    $certFile = Join-Path $env:RUNNER_TEMP 'publisher.pfx'
    try {
        [IO.File]::WriteAllBytes($certFile, [Convert]::FromBase64String($env:HOME_WINDOWS_PFX))
        $password = ConvertTo-SecureString $env:HOME_WINDOWS_PASSWORD -AsPlainText -Force
        $publisher = Import-PfxCertificate -FilePath $certFile -CertStoreLocation Cert:\CurrentUser\My -Password $password
    } finally {
        Remove-Item $certFile -ErrorAction SilentlyContinue
        Remove-Item Env:HOME_WINDOWS_PFX,Env:HOME_WINDOWS_PASSWORD -ErrorAction SilentlyContinue
    }
    $thumb = $publisher.Thumbprint
    if (!$thumb) { throw 'No publisher identity' }
    $flags = @('/DSignedBuild', ('/Shome=signtool.exe sign /sha1 ' + $thumb + ' /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $f'))
    foreach ($file in 'stage/bin/crux-home.exe','stage/plasma/Crux/Plasma/plasmanative.dll') {
        signtool.exe sign /sha1 $thumb /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $file
        signtool.exe verify /pa $file
    }
}
function Test-HomeGraphics {
    # Use the installed Mesa renderer, with no Qt SDK on PATH. The runner
    # has no physical display adapter. Keep this choice local to this test.
    $frames = Join-Path $env:RUNNER_TEMP 'Home graphics'
    New-Item -ItemType Directory -Path $frames | Out-Null
    $env:QT_OPENGL = 'software'
    $env:QT_FORCE_STDERR_LOGGING = '1'
    $log = Join-Path $frames 'graphics.log'
    try {
        $app = Start-Process (Join-Path $target 'bin/crux-home.exe') -WorkingDirectory $frames `
            -ArgumentList '--smoke-test --screenshots --eco' -PassThru -RedirectStandardError $log
        if (!$app.WaitForExit(120000)) {
            $app.Kill()
            $app.WaitForExit()
            throw 'Windows graphics test timed out'
        }
        $app.WaitForExit()
        if ($app.ExitCode -ne 0) { throw "Windows graphics failed with $($app.ExitCode)" }
    } finally {
        Remove-Item Env:QT_OPENGL,Env:QT_FORCE_STDERR_LOGGING -ErrorAction SilentlyContinue
        if (Test-Path $log) { Get-Content $log -Tail 30 }
    }
    Add-Type -AssemblyName System.Drawing
    # A text-only render can pass a state transition. Check for the luminous
    # nucleus at its two different positions and for a dark surrounding field.
    foreach ($pose in @(@('Home', 0.726, 0.411), @('Gyro', 0.50, 0.386))) {
        $image = [System.Drawing.Bitmap]::new((Join-Path $frames "$($pose[0]).png"))
        try {
            $x = [int]($image.Width * $pose[1])
            $y = [int]($image.Height * $pose[2])
            $bright = 0
            foreach ($offset in -4..4) {
                $pixel = $image.GetPixel(($x + $offset), $y)
                if ($pixel.G -gt 115 -and $pixel.B -gt 90) { $bright++ }
            }
            if ($bright -lt 4 -or $image.GetPixel(8, 8).G -gt 110) {
                throw "Missing Plasma image in $($pose[0])"
            }
            Write-Host "$($pose[0]) rendered at $($image.Width)x$($image.Height)"
        } finally {
            $image.Dispose()
        }
    }
}
function Install-HomeTest($path, $expected) {
    $arguments = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR="' + $target + '"'
    $result = Start-Process $path -ArgumentList $arguments -Wait -PassThru
    if ($result.ExitCode -ne 0) { throw "Installer failed with $($result.ExitCode)" }
    if ((Get-ItemProperty $key).DisplayVersion -ne $expected) { throw "Expected $expected" }
    $check = Start-Process (Join-Path $target 'bin/crux-home.exe') -ArgumentList '--check-scene' -Wait -PassThru
    if ($check.ExitCode -ne 0) { throw "Installed scene failed with $($check.ExitCode)" }
    if ((Get-Content $marker) -ne 'retained') { throw 'Profile marker missing' }
}
try {
    # Same application ID, deliberately different installed payload.
    Set-Content $marker 'retained'
    Set-Content stage/installer-version.txt '0.1.0'
    & $compiler '/DHomeVersion=0.1.0' "/O$env:RUNNER_TEMP" '/Fbaseline' apps/home-desktop/installer.iss
    $baseline = Join-Path $env:RUNNER_TEMP 'baseline.exe'
    Set-Content stage/installer-version.txt $version
    & $compiler @flags "/DHomeVersion=$version" apps/home-desktop/installer.iss
    $installer = (Resolve-Path 'dist/*.exe').Path
    if ($thumb) { signtool.exe verify /pa $installer }
    Install-HomeTest $baseline '0.1.0'
    Install-HomeTest $installer $version
    Test-HomeGraphics
    Get-ChildItem -LiteralPath $target -File -Recurse |
        ForEach-Object { [IO.Path]::GetRelativePath($target, $_.FullName) } |
        Sort-Object | Set-Content -Encoding utf8 dist/payload.txt
    if (Select-String -Path dist/payload.txt -Pattern '\\(ffmpegmediaplugin|avcodec|avformat|avutil|swresample|swscale)(-\d+)?\.dll$' -Quiet) {
        throw 'Unexpected FFmpeg dependency in the Windows installation'
    }
    foreach ($relative in 'bin/multimedia/windowsmediaplugin.dll','bin/opengl32sw.dll','bin/crux-home.exe','bin/platforms/qwindows.dll','plasma/Crux/Plasma/plasmanative.dll','licenses/LICENSE','licenses/LGPL-3.0.txt','installer-version.txt') {
        if ((Get-FileHash "stage/$relative").Hash -ne (Get-FileHash "$target/$relative").Hash) {
            throw "Installed file mismatch: $relative"
        }
    }
    Install-HomeTest $baseline '0.1.0'
    if ((Get-Content "$target/installer-version.txt") -ne '0.1.0') { throw 'Rollback failed' }
    $result = Start-Process "$target/unins000.exe" -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait -PassThru
    if ($result.ExitCode -ne 0 -or (Test-Path "$target/bin/crux-home.exe")) { throw 'Uninstall failed' }
} finally {
    if ($thumb) { Remove-Item "Cert:\CurrentUser\My\$thumb" -DeleteKey }
}
