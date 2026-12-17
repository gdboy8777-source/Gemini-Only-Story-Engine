; Inno Setup script for Gemini-Only Story Engine.
; Build with: ISCC.exe /DMyAppVersion=0.1.0 GeminiStoryEngine.iss
; Expects the self-contained publish output in ..\artifacts\publish.
; No API keys or credentials are bundled; users enter their own Gemini key in the app.

#ifndef MyAppVersion
  #define MyAppVersion "0.1.0"
#endif

#ifndef MyAppVersionNumeric
  #define MyAppVersionNumeric "0.3.0"
#endif

#define MyAppName "Gemini-Only Story Engine"
#define MyAppExe "GeminiStoryEngine.exe"

[Setup]
AppId={{B6B1F2E5-3D7A-4C8E-9A52-6F0D1E7A9C41}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher=gdboy8777-source
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\artifacts\installer
OutputBaseFilename=GeminiOnlyStoryEngine-Setup-{#MyAppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
UninstallDisplayIcon={app}\{#MyAppExe}
SetupIconFile=..\src\GeminiStoryEngine.Desktop\Assets\app.ico
AppMutex=GeminiOnlyStoryEngine.SingleInstance
CloseApplications=yes
ShowLanguageDialog=no
AppPublisherURL=https://github.com/gdboy8777-source/Gemini-Only-Story-Engine
VersionInfoVersion={#MyAppVersionNumeric}
MinVersion=10.0.17763

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Additional shortcuts:"

[Files]
Source: "..\artifacts\publish\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExe}"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent
