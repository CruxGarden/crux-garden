# Disposable graphics runner with no Qt SDK or signing credentials.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$target = Join-Path $env:RUNNER_TEMP 'Home graphics install'
$archive = Join-Path $env:RUNNER_TEMP 'mesa.7z'
$mesa = Join-Path $env:RUNNER_TEMP 'mesa'
$uri = 'https://github.com/pal1000/mesa-dist-win/releases/download/26.2.8/mesa3d-26.2.8-release-msvc.7z'
Write-Host 'Downloading the test-only renderer'
curl.exe --fail --location --silent --show-error --retry 2 --retry-all-errors --max-time 90 --output $archive $uri
if ((Get-FileHash $archive).Hash -ne 'e4d6da116961fc5ab94c0b94ec3717a2f1c6fb93571d39f7544a20bb56c13c53') {
    throw 'Test renderer checksum mismatch'
}
7z e $archive "-o$mesa" 'x64/opengl32.dll' 'x64/libgallium_wgl.dll'
Rename-Item "$mesa/opengl32.dll" opengl32sw.dll
$env:QT_OPENGL_DLL = "$mesa\opengl32sw.dll"
$env:GALLIUM_DRIVER = 'llvmpipe'
$env:Path = "$mesa;$env:Path"

function Test-HomeGraphics {
    $frames = Join-Path $env:RUNNER_TEMP 'Home graphics'
    New-Item -ItemType Directory -Path $frames | Out-Null
    $env:QT_OPENGL = 'software'
    $env:QT_FORCE_STDERR_LOGGING = '1'
    $log = Join-Path $frames 'graphics.log'
    try {
        $demo = Start-Process (Join-Path $target 'bin/crux-home.exe') -WorkingDirectory $frames `
            -ArgumentList '--check-demo' -PassThru -Wait
        if ($demo.ExitCode -ne 0) { throw "Interactive Home check failed with $($demo.ExitCode)" }
        # Match the other installed navigation probes. Leave the two frame
        # checks below on Mesa, without forcing every navigation tick through it.
        $navLog = Join-Path $frames 'navigation.log'
        $profilesLog = Join-Path $frames 'profiles.log'
        Write-Host 'Checking the installed Home service and navigation'
        try {
            $env:QT_QUICK_BACKEND = 'software'
            $nav = Start-Process (Join-Path $target 'bin/crux-home.exe') -WorkingDirectory $frames `
                -ArgumentList '--check-home-navigation' -RedirectStandardError $navLog -PassThru -Wait
            if ($nav.ExitCode -ne 0) { throw "Garden navigation failed with $($nav.ExitCode)" }
            $profiles = Start-Process (Join-Path $target 'bin/crux-home.exe') -WorkingDirectory $frames `
                -ArgumentList '--check-profiles --ai-off --silent' -RedirectStandardError $profilesLog -PassThru -Wait
            if ($profiles.ExitCode -ne 0) { throw "Profile check failed with $($profiles.ExitCode)" }
        } finally {
            Remove-Item Env:QT_QUICK_BACKEND -ErrorAction SilentlyContinue
            if (Test-Path $profilesLog) { Get-Content $profilesLog -Tail 30 }
            if (Test-Path $navLog) { Get-Content $navLog -Tail 30 }
        }
        Write-Host 'Rendering installed Home and Gyro with Mesa'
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
    foreach ($pose in @(@('Home', 0.50, 0.53), @('Gyro', 0.50, 0.43))) {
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
$installer = (Resolve-Path 'dist/*.exe').Path
if ((Get-FileHash $installer).Hash -ne (Get-Content dist/SHA256SUMS -Raw).Substring(0,64)) {
    throw 'Installer checksum mismatch'
}
$arguments = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR="' + $target + '"'
$result = Start-Process $installer -ArgumentList $arguments -Wait -PassThru
if ($result.ExitCode -ne 0) { throw "Setup failed with $($result.ExitCode)" }
try {
    Test-HomeGraphics
} finally {
    $result = Start-Process "$target/unins000.exe" -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait -PassThru
    if ($result.ExitCode -ne 0) { throw 'Could not uninstall graphics fixture' }
}
