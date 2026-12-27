#ifndef HomeVersion
#define HomeVersion "0.1.0"
#endif
#ifndef HomeStage
#define HomeStage "stage"
#endif
[Setup]
AppId=garden.crux.Home
AppName=Crux Garden Home
AppVersion={#HomeVersion}
VersionInfoVersion={#HomeVersion}
#ifdef SignedBuild
SignTool=home
SignedUninstaller=yes
#endif
DefaultDirName={localappdata}\Programs\Crux Garden Home
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\..\dist
OutputBaseFilename=Crux-Garden-Home-Setup-x64
WizardStyle=modern
Compression=lzma2
UninstallDisplayIcon={app}\bin\crux-home.exe

[Files]
Source: "..\..\{#HomeStage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{autoprograms}\Crux Garden Home"; Filename: "{app}\bin\crux-home.exe"; AppUserModelID: "garden.crux.Home"

[Run]
Filename: "{app}\bin\crux-home.exe"; Description: "Open Crux Garden Home"; Flags: postinstall nowait skipifsilent
