$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$target = Join-Path $env:RUNNER_TEMP 'Home test install'
$programs = [Environment]::GetFolderPath('Programs')
$shortcut = Join-Path $programs 'Crux Garden Home.lnk'
if (Test-Path -LiteralPath $shortcut) { throw 'Expected a clean per-user Start menu for the Home installer test' }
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
    foreach ($file in 'stage/bin/crux-home.exe','stage/plasma/Crux/Plasma/plasmanative.dll','stage/files/node_modules/better-sqlite3/prebuilds/win32-x64.node') {
        signtool.exe sign /sha1 $thumb /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $file
        signtool.exe verify /pa $file
    }
}
function Test-HomeIdentity {
    if (!(Test-Path -LiteralPath $shortcut -PathType Leaf)) { throw 'Missing per-user Home shortcut' }
    $shell = New-Object -ComObject Shell.Application
    $item = $shell.NameSpace($programs).ParseName('Crux Garden Home.lnk')
    $appId = $item.ExtendedProperty('System.AppUserModel.ID')
    if ($appId -cne 'garden.crux.Home') { throw 'Incorrect Start menu AppUserModelID' }
    $executable = Join-Path $target 'bin\crux-home.exe'
    if ($item.GetLink.Path -ne $executable) { throw 'Incorrect Home shortcut target' }
    # Check the process identity without opening a profile or posting a notification.
    $check = Start-Process $executable -ArgumentList '--check-windows-identity', $appId -Wait -PassThru
    if ($check.ExitCode -ne 0) { throw 'Installed process and shortcut identities differ' }
    Write-Host "Verified Start menu and process AppUserModelID $appId"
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
    Test-HomeIdentity
    $check = Start-Process (Join-Path $target 'bin/crux-home.exe') -ArgumentList '--check-scene' -Wait -PassThru
    if ($check.ExitCode -ne 0) { throw "Installed scene failed with $($check.ExitCode)" }
    $service = Start-Process (Join-Path $target 'bin/crux-home.exe') -ArgumentList '--check-home-service' -Wait -PassThru
    if ($service.ExitCode -ne 0) { throw "Installed Home service failed with $($service.ExitCode)" }
    # Exercise the installed runtime with a fresh temporary Calendar.
    # This probe never submits a notification or schedules a task.
    $before = $env:Path
    try {
        $env:Path = (Join-Path $target 'bin') + ';' + $before
        & .\build\home-quit-plan-check.exe "$target\files\node.exe" "$target\files\home.cjs"
    } finally {
        $env:Path = $before
    }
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
    foreach ($relative in 'bin/multimedia/windowsmediaplugin.dll', 'bin/platforms/qwindows.dll', 'bin/imageformats/qsvg.dll',
                          'plasma/Crux/Plasma/plasmanative.dll', 'licenses/LICENSE', 'licenses/LGPL-3.0.txt') {
        if (!(Test-Path -LiteralPath "$target/$relative" -PathType Leaf)) { throw "Missing $relative" }
    }
    $stage = (Resolve-Path stage).Path
    foreach ($file in Get-ChildItem -LiteralPath $stage -Recurse -File) {
        $relative = [IO.Path]::GetRelativePath($stage, $file.FullName)
        if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath "$target/$relative").Hash) {
            throw "Installed file mismatch: $relative"
        }
    }
    # Match installed runtime bytes to the redistributable source, independently
    # of the staging comparison. Keep host-specific paths out of the artifact.
    $crt = @(Get-ChildItem -Directory -Path "$env:VCToolsRedistDir/x64/Microsoft.VC*.CRT")
    if ($crt.Count -ne 1) { throw 'Expected one x64 MSVC runtime directory' }
    $runtime = foreach ($source in Get-ChildItem -LiteralPath ($crt[0].FullName) -File -Filter '*.dll') {
        $relative = 'bin/' + $source.Name
        if (!(Test-Path -LiteralPath "$target/$relative")) { continue }
        $file = Get-Item -LiteralPath "$target/$relative"
        $hash = (Get-FileHash -LiteralPath $file.FullName).Hash
        if ($hash -ne (Get-FileHash -LiteralPath $source.FullName).Hash) { throw "Wrong CRT file: $relative" }
        $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
        $version = $file.VersionInfo.FileVersion
        if (!$version) { throw "Missing CRT version: $relative" }
        Write-Host "Installed CRT $relative $version $($signature.Status) SHA256 $hash"
        [pscustomobject]@{
            installed = $relative
            origin = "x64/$($crt[0].Name)/$($source.Name)"
            version = $version
            bytes = $file.Length
            sha256 = $hash
            signature = $signature.Status
            signer = $signature.SignerCertificate.Subject
        }
    }
    $runtime | Sort-Object installed | Export-Csv dist/windows-runtime.csv -NoTypeInformation -Encoding utf8
    Install-HomeTest $baseline '0.1.0' 'baseline-stage'
    $result = Start-Process "$target/unins000.exe" -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait -PassThru
    if ($result.ExitCode -ne 0 -or (Test-Path "$target/bin/crux-home.exe")) { throw 'Uninstall failed' }
    if (Test-Path -LiteralPath $shortcut) { throw 'Uninstall left the Home shortcut behind' }
} finally {
    if ($thumb) { Remove-Item "Cert:\CurrentUser\My\$thumb" -DeleteKey }
}
