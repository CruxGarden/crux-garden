param([switch]$SetupWorker)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

# Inno launches a second executable and the Calendar check starts Node.
# Bound the parent wait and retire only that test's process tree on timeout.
# Keep command arguments (including signing parameters) out of diagnostics.
function Invoke-HomeTestProcess {
    param(
        [string]$Label,
        [string]$FilePath,
        [string[]]$Arguments,
        [ValidateRange(1, 900)][int]$TimeoutSeconds,
        [string]$RuntimeBin
    )
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $FilePath
    $start.WorkingDirectory = (Get-Location).ProviderPath
    $start.UseShellExecute = $false
    foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
    if ($RuntimeBin) {
        $start.Environment['PATH'] = $RuntimeBin + [IO.Path]::PathSeparator + $env:PATH
    }
    Write-Host "Starting $Label (limit $TimeoutSeconds s)"
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $process = [Diagnostics.Process]::Start($start)
    try {
        if (!$process.WaitForExit(1000 * $TimeoutSeconds)) {
            Write-Warning "$Label exceeded $TimeoutSeconds s. Stopping its process tree."
            try { $process.Kill($true) } catch {
                if (!$process.HasExited) { Write-Warning "Could not stop the entire $Label process tree" }
            }
            if (!$process.WaitForExit(5000)) { Write-Warning "$Label did not exit after termination" }
            throw "$Label timed out after $TimeoutSeconds s"
        }
        if ($process.ExitCode -ne 0) { throw "$Label failed with exit code $($process.ExitCode)" }
        Write-Host "Passed $Label ($($clock.ElapsedMilliseconds) ms)"
    } finally {
        $process.Dispose()
    }
}

if (!$SetupWorker) {
    # Shell COM, signature lookup and file checks also run synchronously.
    # Keep a final bound even if one of those calls stalls inside PowerShell.
    Invoke-HomeTestProcess 'Windows setup suite' (Join-Path $PSHOME 'pwsh.exe') @(
        '-NoLogo', '-NoProfile', '-NonInteractive', '-File', $PSCommandPath, '-SetupWorker'
    ) 900
    return
}

$target = Join-Path $env:RUNNER_TEMP 'Home test install'
$programs = [Environment]::GetFolderPath('Programs')
$shortcut = Join-Path $programs 'Crux Garden Home.lnk'
if (Test-Path -LiteralPath $shortcut) { throw 'Expected a clean per-user Start menu for the Home installer test' }
$compiler = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Inno Setup 6\ISCC.exe'
$marker = Join-Path $env:LOCALAPPDATA 'Home-test-marker'
$version = (Get-Content build/VERSION -Raw).Trim()
# Both versions use this run's Qt deployment. Only the candidate goes to dist.
Write-Host 'Staging baseline and candidate for Windows setup tests'
Copy-Item -LiteralPath stage -Destination baseline-stage -Recurse
Copy-Item -LiteralPath baseline-app/bin/crux-home.exe -Destination baseline-stage/bin/crux-home.exe -Force
if ((Get-FileHash baseline-stage/bin/crux-home.exe).Hash -eq (Get-FileHash stage/bin/crux-home.exe).Hash) {
    throw 'Replacement test requires two distinct builds'
}
$flags = @()
$thumb = $null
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
}
function Test-HomeIdentity($phase) {
    Write-Host "Checking $phase Start menu shortcut"
    if (!(Test-Path -LiteralPath $shortcut -PathType Leaf)) { throw 'Missing per-user Home shortcut' }
    $shell = New-Object -ComObject Shell.Application
    $item = $shell.NameSpace($programs).ParseName('Crux Garden Home.lnk')
    $appId = $item.ExtendedProperty('System.AppUserModel.ID')
    if ($appId -cne 'garden.crux.Home') { throw 'Incorrect Start menu AppUserModelID' }
    $executable = Join-Path $target 'bin\crux-home.exe'
    if ($item.GetLink.Path -ne $executable) { throw 'Incorrect Home shortcut target' }
    # Check the process identity without opening a profile or posting a notification.
    Invoke-HomeTestProcess "$phase process identity" $executable @('--check-windows-identity', $appId) 30
    Write-Host "Verified Start menu and process AppUserModelID $appId"
}
function Install-HomeTest($phase, $path, $expected, $source) {
    $readVersion = 'import sys; sys.path.insert(0, "apps/home-desktop"); import home_update; '
    $checkSetup = $readVersion + 'home_update.check_windows_version(*sys.argv[1:])'
    Invoke-HomeTestProcess "$phase setup version $expected" python.exe @('-B', '-c', $checkSetup, $path, $expected) 60
    $installArgs = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/DIR=$target")
    Invoke-HomeTestProcess "$phase install $expected" $path $installArgs 180
    $checkInstalled = $readVersion + 'v=home_update.installed("exe"); sys.exit(0 if v==sys.argv[1] else "Unexpected installed version "+v)'
    Invoke-HomeTestProcess "$phase installed version $expected" python.exe @('-B', '-c', $checkInstalled, $expected) 60
    $hash = (Get-FileHash "$target/bin/crux-home.exe").Hash
    if ($hash -ne (Get-FileHash "$source/bin/crux-home.exe").Hash) { throw "Unexpected executable for $expected" }
    Write-Host "Installed Home $expected SHA256 $hash"
    Test-HomeIdentity $phase
    $bin = Join-Path $target 'bin'
    $homeExe = Join-Path $bin 'crux-home.exe'
    Invoke-HomeTestProcess "$phase scene" $homeExe @('--check-scene') 30
    Invoke-HomeTestProcess "$phase Home service" $homeExe @('--check-home-service') 120
    # Exercise the installed runtime with a fresh temporary Calendar.
    # This probe never submits a notification or schedules a task.
    $probe = (Resolve-Path -LiteralPath 'build/home-quit-plan-check.exe').Path
    Invoke-HomeTestProcess "$phase Calendar handoff" $probe @("$target\files\node.exe", "$target\files\home.cjs") 180 $bin
    if ((Get-Content $marker) -ne 'retained') { throw 'Profile marker missing' }
}
try {
    if ($thumb) {
        foreach ($file in 'stage/bin/crux-home.exe','stage/plasma/Crux/Plasma/plasmanative.dll','stage/files/node_modules/better-sqlite3/prebuilds/win32-x64.node') {
            $signArgs = @('sign', '/sha1', $thumb, '/fd', 'SHA256', '/tr', 'http://timestamp.digicert.com', '/td', 'SHA256', $file)
            Invoke-HomeTestProcess "sign $file" signtool.exe $signArgs 120
            Invoke-HomeTestProcess "verify $file" signtool.exe @('verify', '/pa', $file) 60
        }
    }
    Set-Content $marker 'retained'
    $installerScript = 'apps/home-desktop/installer.iss'
    $baselineArgs = @('/DHomeVersion=0.1.0', '/DHomeStage=baseline-stage', "/O$env:RUNNER_TEMP", '/Fbaseline', $installerScript)
    Invoke-HomeTestProcess 'baseline compiler' $compiler $baselineArgs 300
    $baseline = Join-Path $env:RUNNER_TEMP 'baseline.exe'
    Invoke-HomeTestProcess 'candidate compiler' $compiler ($flags + @("/DHomeVersion=$version", $installerScript)) 300
    $installer = (Resolve-Path 'dist/*.exe').Path
    if ($thumb) { Invoke-HomeTestProcess 'verify installer' signtool.exe @('verify', '/pa', $installer) 60 }
    Install-HomeTest 'baseline' $baseline '0.1.0' 'baseline-stage'
    Install-HomeTest 'upgrade' $installer $version 'stage'
    Write-Host 'Checking installed payload and runtime signatures'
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
        Write-Host "Checking installed CRT signature $relative"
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
    Install-HomeTest 'rollback' $baseline '0.1.0' 'baseline-stage'
    Invoke-HomeTestProcess 'uninstall' "$target\unins000.exe" @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART') 120
    # Inno may finish removing the shortcut from a temporary cleanup process.
    $cleanup = [Diagnostics.Stopwatch]::StartNew()
    while ($cleanup.Elapsed.TotalSeconds -lt 15 -and
           ((Test-Path "$target/bin/crux-home.exe") -or (Test-Path -LiteralPath $shortcut))) {
        Start-Sleep -Milliseconds 250
    }
    if (Test-Path "$target/bin/crux-home.exe") { throw 'Uninstall left the Home executable behind' }
    if (Test-Path -LiteralPath $shortcut) { throw 'Uninstall left the Home shortcut behind' }
} finally {
    if ($thumb) { Remove-Item "Cert:\CurrentUser\My\$thumb" -DeleteKey }
}
