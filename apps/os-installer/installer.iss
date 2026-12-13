[Setup]
AppId=garden.crux.Installer
AppName=Crux Garden Installer
AppVersion={#InstallerVersion}
VersionInfoVersion={#InstallerVersion}
DefaultDirName={localappdata}\Programs\Crux Garden Installer
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
#ifdef SignedBuild
SignTool=publisher
SignedUninstaller=yes
#endif
WizardStyle=modern
OutputDir=..\..\dist
OutputBaseFilename=Crux-Garden-Installer-Setup-x64
UninstallDisplayIcon={app}\bin\installer.exe
Compression=lzma2

[Files]
Source: "..\..\stage\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{autoprograms}\Crux Garden Installer"; Filename: "{app}\bin\installer.exe"

[Run]
Filename: "{app}\bin\installer.exe"; Description: "Open Crux Garden Installer"; Flags: postinstall nowait skipifsilent
