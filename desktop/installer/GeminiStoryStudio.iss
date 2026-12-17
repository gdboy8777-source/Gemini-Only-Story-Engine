; Inno Setup script — GeminiStoryStudio (native Windows desktop studio).
; Build with: ISCC.exe /DMyAppVersion=0.2.4 GeminiStoryStudio.iss
; Expects the packaged Electron app in ..\dist\win-unpacked (built by
; scripts\assemble.ps1). No API keys or credentials are bundled; the key is
; entered in-app and stored with Windows DPAPI.
;
; Per-user data lives in {localappdata}\GeminiStoryStudio (projects, audio,
; DPAPI key). It is intentionally NOT under {app} so upgrades and uninstall
; preserve user work.

#ifndef MyAppVersion
  #define MyAppVersion "0.2.4"
#endif

#define MyAppName "GeminiStoryStudio"
#define MyAppExe "GeminiStoryStudio.exe"

[Setup]
AppId={{7E2A9C41-5D8B-4E6F-A1C3-9B0D2E4F6A81}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher=gdboy8777-source
AppPublisherURL=https://github.com/gdboy8777-source/Gemini-Only-Story-Engine
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\dist\installer
OutputBaseFilename=GeminiStoryStudio-Setup-{#MyAppVersion}-win-x64
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
UninstallDisplayIcon={app}\{#MyAppExe}
UninstallDisplayName={#MyAppName}
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\dist\win-unpacked\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"

[Run]
Filename: "{app}\{#MyAppExe}"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent
