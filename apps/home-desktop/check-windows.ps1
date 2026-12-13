$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$target = Join-Path $env:RUNNER_TEMP 'Home test install'
$compiler = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Inno Setup 6\ISCC.exe'
$marker = Join-Path $env:LOCALAPPDATA 'Home-test-marker'
$version = (Get-Content build/VERSION -Raw).Trim()
# Both versions use this run's Qt deployment. Only the candidate goes to dist.
Copy-Item -LiteralPath stage -Destination baseline-stage -Recurse
Copy-Item -LiteralPath baseline-app/bin/crux-home.exe -Destination baseline-stage/bin/crux-home.exe -Force
if ((Get-FileHash baseline-stage/bin/crux-home.exe).Hash -eq (Get-FileHash stage/bin/crux-home.exe).Hash) {
    throw 'Replacement test requires two distinct builds'
}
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
function Install-HomeTest($path, $expected, $source) {
    python -B -c 'import sys; sys.path.insert(0, "apps/home-desktop"); import home_update; home_update.check_windows_version(*sys.argv[1:])' $path $expected
    $arguments = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR="' + $target + '"'
    $result = Start-Process $path -ArgumentList $arguments -Wait -PassThru
    if ($result.ExitCode -ne 0) { throw "Installer failed with $($result.ExitCode)" }
    $installed = python -B -c 'import sys; sys.path.insert(0, "apps/home-desktop"); import home_update; print(home_update.installed("exe"))'
    if ($installed -ne $expected) { throw "Expected $expected, found $installed" }
    $hash = (Get-FileHash "$target/bin/crux-home.exe").Hash
    if ($hash -ne (Get-FileHash "$source/bin/crux-home.exe").Hash) { throw "Unexpected executable for $expected" }
    Write-Host "Installed Home $installed SHA256 $hash"
    $check = Start-Process (Join-Path $target 'bin/crux-home.exe') -ArgumentList '--check-scene' -Wait -PassThru
    if ($check.ExitCode -ne 0) { throw "Installed scene failed with $($check.ExitCode)" }
    if ((Get-Content $marker) -ne 'retained') { throw 'Profile marker missing' }
}
try {
    Set-Content $marker 'retained'
    & $compiler '/DHomeVersion=0.1.0' '/DHomeStage=baseline-stage' "/O$env:RUNNER_TEMP" '/Fbaseline' apps/home-desktop/installer.iss
    $baseline = Join-Path $env:RUNNER_TEMP 'baseline.exe'
    & $compiler @flags "/DHomeVersion=$version" apps/home-desktop/installer.iss
    $installer = (Resolve-Path 'dist/*.exe').Path
    if ($thumb) { signtool.exe verify /pa $installer }
    Install-HomeTest $baseline '0.1.0' 'baseline-stage'
    Install-HomeTest $installer $version 'stage'
    Get-ChildItem -LiteralPath $target -File -Recurse |
        ForEach-Object { [IO.Path]::GetRelativePath($target, $_.FullName) } |
        Sort-Object | Set-Content -Encoding utf8 dist/payload.txt
    if (Select-String -Path dist/payload.txt -Pattern '\\(ffmpegmediaplugin|avcodec|avformat|avutil|swresample|swscale)(-\d+)?\.dll$' -Quiet) {
        throw 'Unexpected FFmpeg dependency in the Windows installation'
    }
    $required = @(
        'bin/msvcp140.dll', 'bin/vcruntime140.dll', 'bin/vcruntime140_1.dll',
        'bin/multimedia/windowsmediaplugin.dll', 'bin/crux-home.exe',
        'bin/platforms/qwindows.dll', 'plasma/Crux/Plasma/plasmanative.dll',
        'licenses/LICENSE', 'licenses/LGPL-3.0.txt'
    )
    foreach ($relative in $required) {
        if ((Get-FileHash "stage/$relative").Hash -ne (Get-FileHash "$target/$relative").Hash) {
            throw "Installed file mismatch: $relative"
        }
    }
    Install-HomeTest $baseline '0.1.0' 'baseline-stage'
    $result = Start-Process "$target/unins000.exe" -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait -PassThru
    if ($result.ExitCode -ne 0 -or (Test-Path "$target/bin/crux-home.exe")) { throw 'Uninstall failed' }
} finally {
    if ($thumb) { Remove-Item "Cert:\CurrentUser\My\$thumb" -DeleteKey }
}
