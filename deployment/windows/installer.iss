#define Product "HisabPro"
#define Version "0.2.0"
#ifndef Bundle
  #define Bundle "..\..\.local-test\installer-bundle"
#endif

[Setup]
AppId={{7BAF764A-ABCE-4554-BF14-4BFE31D36008}
AppName={#Product}
AppVersion={#Version}
DefaultDirName={autopf}\HisabPro
DefaultGroupName=HisabPro
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
Compression=lzma2
SolidCompression=yes
OutputBaseFilename=HisabPro-Setup-x64
UninstallDisplayName=HisabPro

[Files]
Source: "{#Bundle}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autodesktop}\HisabPro"; Filename: "http://127.0.0.1:3000/"
Name: "{group}\HisabPro"; Filename: "http://127.0.0.1:3000/"

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\deployment\windows\install.ps1"" -PrepareOnly"; Flags: runhidden waituntilterminated

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\deployment\windows\uninstall.ps1"""; Flags: runhidden waituntilterminated; RunOnceId: RemoveHisabProService

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  StopScript, PowerShell: String;
begin
  Result := '';
  StopScript := ExpandConstant('{app}\deployment\windows\stop-service.ps1');
  PowerShell := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
  if FileExists(StopScript) then
    if (not Exec(PowerShell, '-NoProfile -ExecutionPolicy Bypass -File "' + StopScript + '"',
                 '', SW_HIDE, ewWaitUntilTerminated, ResultCode)) or (ResultCode <> 0) then
      Result := 'Could not stop the existing HisabPro service. The installation was cancelled.';
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssDone then
    MsgBox('Edit ' + ExpandConstant('{commonappdata}\HisabPro\config\.env') +
      ' with your local MySQL settings, then run deployment\windows\install.ps1 as an administrator to migrate and start HisabPro.',
      mbInformation, MB_OK);
end;
