# Run only on a disposable Windows build host, with the release toolchain active.
[CmdletBinding(DefaultParameterSetName='Publisher')]
param(
    [Parameter(Mandatory, ParameterSetName='Test')][switch]$TestOnly,
    [Parameter(Mandatory, ParameterSetName='Publisher')][ValidatePattern('^[a-fA-F0-9]{40}$')][string]$Thumbprint
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$TestOnly -and !$Thumbprint) { throw 'A signing identity is required' }
$compiler = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Inno Setup 6\ISCC.exe'
$version = (Get-Content build/INSTALLER_VERSION -Raw).Trim()
if ($version -notmatch '^0\.1\.[1-9][0-9]*$') { throw 'Invalid installer build version' }
$work = Join-Path $env:RUNNER_TEMP 'Installed helper test'
$target = Join-Path $work 'Crux Garden Installer'
$exe = Join-Path $target 'bin/installer.exe'
$licenses = 'stage/licenses'
$deps = "$env:VCPKG_INSTALLATION_ROOT/installed/x64-windows"
New-Item -ItemType Directory -Path $work,'stage/bin',$licenses,'dist' | Out-Null
Copy-Item build/installer.exe stage/bin/
Copy-Item apps/os-installer/Main.qml build/scene/
windeployqt --release --no-compiler-runtime --no-opengl-sw --skip-plugin-types qmltooling,sqldrivers `
    --no-system-d3d-compiler --no-system-dxc-compiler `
    --qmldir build/scene --dir stage/bin stage/bin/installer.exe
Copy-Item "$deps/bin/libcrypto-3-x64.dll","$deps/bin/zstd.dll" stage/bin/
Copy-Item LICENSE,apps/home-desktop/licenses/*.txt,packages/garden-ui/fonts/Outfit-OFL.txt,packages/garden-ui/fonts/CormorantGaramond-OFL.txt $licenses
Copy-Item kit/plasma-src/LICENSE "$licenses/Plasma-UI-LICENSE"
Copy-Item kit/plasma-src/plasma-native/LICENSE "$licenses/Plasma-Native-LICENSE"
Copy-Item "$deps/share/openssl/copyright" "$licenses/OpenSSL.txt"
Copy-Item "$deps/share/zstd/copyright" "$licenses/Zstandard.txt"
Set-Content "$licenses/NOTICE.txt" @'
Crux Garden Installer dynamically links Qt under LGPLv3. You may replace
Qt with interface-compatible libraries and reverse engineer this program
to debug those modifications. See LGPL-3.0.txt and GPL-3.0.txt. OpenSSL,
Zstandard, Microsoft runtime libraries and fonts have separate terms.
Etcher is a separate program. This package does not include it.
'@
$crt = @(Get-ChildItem -Directory -Path "$env:VCToolsRedistDir/x64/Microsoft.VC*.CRT")
if ($crt.Count -ne 1) { throw 'Expected one Visual C++ runtime directory' }
python -B experiments/home-audit/windows_runtime.py deploy stage ($crt[0].FullName)

python -B experiments/home-audit/sources/bundle.py Installer windows stage "$env:CMAKE_PREFIX_PATH/sbom" dist/qt

function Test-PublisherSignature($File) {
    if ($TestOnly) { return }
    signtool.exe verify /pa $File
    $signature = Get-AuthenticodeSignature -LiteralPath $File
    if ($signature.SignerCertificate.Thumbprint -ne $Thumbprint -or !$signature.TimeStamperCertificate) {
        throw "Wrong publisher or missing timestamp on $File"
    }
}
$flags = @()
if (!$TestOnly) {
    signtool.exe sign /sha1 $Thumbprint /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 stage/bin/installer.exe
    Test-PublisherSignature 'stage/bin/installer.exe'
    $flags = @('/DSignedBuild', ('/Spublisher=signtool.exe sign /sha1 ' + $Thumbprint + ' /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $f'))
}
& $compiler @flags "/DInstallerVersion=$version" apps/os-installer/installer.iss
$setup = (Resolve-Path 'dist/Crux-Garden-Installer-Setup-x64.exe').Path
Test-PublisherSignature $setup
$arguments = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR="' + $target + '"'
$install = Start-Process $setup -ArgumentList $arguments -Wait -PassThru
if ($install.ExitCode -ne 0) { throw "Setup failed with $($install.ExitCode)" }
Test-PublisherSignature $exe
Test-PublisherSignature "$target/unins000.exe"
Get-ChildItem stage -File -Recurse | ForEach-Object {
    $relative = [IO.Path]::GetRelativePath((Resolve-Path stage).Path, $_.FullName)
    if ((Get-FileHash $_.FullName).Hash -ne (Get-FileHash -LiteralPath (Join-Path $target $relative)).Hash) {
        throw "Installed file mismatch for $relative"
    }
    $relative
} | Sort-Object | Set-Content dist/payload.txt

# Exercise the installed executable independently of the developer Qt and vcpkg trees.
$env:Path = "$env:SystemRoot\System32;$env:SystemRoot"
$env:QSG_RHI_BACKEND = 'd3d11'
$env:QSG_RHI_PREFER_SOFTWARE_RENDERER = '1'
$env:QT_FORCE_STDERR_LOGGING = '1'
$log = Join-Path $work 'helper.log'
$process = Start-Process $exe -ArgumentList '--screenshot' -WorkingDirectory $work -RedirectStandardError $log -PassThru
if (!$process.WaitForExit(210000)) {
    $process.Kill()
    Get-Content $log
    throw 'Installed app timed out'
}
$process.WaitForExit()
Get-Content $log
if ($process.ExitCode -ne 0) { throw "Installed app failed with $($process.ExitCode)" }
if (Select-String -LiteralPath $log -Pattern 'shader compilation failed|error X[0-9]{4}|Failed to create graphics pipeline' -Quiet) {
    throw 'Installer graphics pipeline failed'
}
# A saved frame and valid channel can coexist with an empty ShaderEffect.
# Sample the luminous nucleus at Main.qml's stage.pearl and the dark surround.
Add-Type -AssemblyName System.Drawing
$frame = [System.Drawing.Bitmap]::new((Join-Path $work 'Installer.png'))
try {
    $x = [int]($frame.Width * .745)
    $y = [int]($frame.Height * .43)
    $lit = 0
    foreach ($offset in -4..4) {
        $pixel = $frame.GetPixel(($x + $offset), $y)
        if ($pixel.G -gt 115 -and $pixel.B -gt 90) { $lit++ }
    }
    if ($lit -lt 5 -or $frame.GetPixel(8, 8).G -gt 110) { throw 'Installer did not render Gyro' }
    Write-Host "Verified Installer nucleus and background at $($frame.Width)x$($frame.Height)"
} finally {
    $frame.Dispose()
}
Copy-Item "$work/Installer.png" dist/
$uninstall = Start-Process "$target/unins000.exe" -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait -PassThru
if ($uninstall.ExitCode -ne 0 -or (Test-Path $exe)) { throw 'Uninstall failed' }
Set-Content dist/VERSION $version
Set-Content dist/SOURCE $env:GITHUB_SHA
Set-Content dist/SHA256SUMS ((Get-FileHash $setup).Hash.ToLowerInvariant() + '  ' + [IO.Path]::GetFileName($setup))
