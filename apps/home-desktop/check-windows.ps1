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
        'licenses/LICENSE', 'licenses/LGPL-3.0.txt', 'installer-version.txt'
    )
    foreach ($relative in $required) {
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
