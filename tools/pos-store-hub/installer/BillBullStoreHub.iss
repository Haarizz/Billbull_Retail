; BillBull Store Hub - Inno Setup installer script
;   npm run build:installer   (builds dist\BillBullStoreHub.exe, then compiles this)
; Produces installer\output\BillBullStoreHubSetup-<version>.exe
;
; What setup does (admin rights needed: the hub runs as SYSTEM from boot):
;   1. Stops a running hub (scheduled task + BillBullStoreHub.exe) before replacing files.
;   2. Installs the exe, README and the "Store Hub command prompt" helper.
;   3. Creates %ProgramData%\BillBullStoreHub for Administrators and SYSTEM only (it holds the
;      hub's private keys), then runs "init" once. init never replaces existing keys, so an
;      upgrade or repair keeps the hub's identity and every till's pairing.
;   4. Optional tasks: inbound TCP 19780 on the Private firewall profile only; a scheduled
;      task that starts the hub at boot as SYSTEM, no time limit, restarting on failure.
;   5. Shows the public key to paste into BillBull Retail.
; Uninstall removes the task and firewall rule and leaves the data folder (keys, copies).
; Unattended: BillBullStoreHubSetup-x.y.z.exe /VERYSILENT /SUPPRESSMSGBOXES /HUBNAME="Front shop hub"

#define MyAppName "BillBull Store Hub"
; Keep in lockstep with tools/pos-store-hub/package.json "version".
#define MyAppVersion "0.1.0"
#define MyAppPublisher "BillBull"
#define MyAppExeName "BillBullStoreHub.exe"
#define HubPort "19780"

[Setup]
AppId={{3E5B7C2A-91D4-4F0B-A6E2-7D3C8B1F5A90}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=admin
DefaultDirName={autopf}\BillBull\StoreHub
OutputDir=output
OutputBaseFilename=BillBullStoreHubSetup-{#MyAppVersion}
Compression=lzma
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\{#MyAppExeName}
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "firewall"; Description: "Allow tills on the shop network to reach the hub (TCP {#HubPort}, Private networks only)"
Name: "autostart"; Description: "Start the hub when this PC starts (runs as SYSTEM, no sign-in needed)"

[Dirs]
Name: "{commonappdata}\BillBullStoreHub"; Flags: uninsneveruninstall

[Files]
Source: "..\dist\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "hub-prompt.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "hub-task.ps1"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Store Hub command prompt"; Filename: "{app}\hub-prompt.cmd"; WorkingDir: "{app}"
Name: "{group}\New till pairing code"; Filename: "{app}\hub-prompt.cmd"; Parameters: "pair-code"; WorkingDir: "{app}"
Name: "{group}\Hub status"; Filename: "{app}\hub-prompt.cmd"; Parameters: "status"; WorkingDir: "{app}"
Name: "{group}\Show public key"; Filename: "{win}\notepad.exe"; Parameters: """{app}\public-key.txt"""
Name: "{group}\Hub log"; Filename: "{app}\hub-prompt.cmd"; Parameters: "log"; WorkingDir: "{app}"
Name: "{group}\Read me"; Filename: "{win}\notepad.exe"; Parameters: """{app}\README.md"""

[Run]
Filename: "{sys}\icacls.exe"; Parameters: """{commonappdata}\BillBullStoreHub"" /inheritance:r /grant:r *S-1-5-32-544:(OI)(CI)F *S-1-5-18:(OI)(CI)F"; Flags: runhidden waituntilterminated; StatusMsg: "Restricting the data folder..."
Filename: "{cmd}"; Parameters: "/d /c """"{app}\{#MyAppExeName}"" init --name ""{code:HubName}"" > ""{app}\public-key.txt"" 2>&1"""; Flags: runhidden waituntilterminated; StatusMsg: "Creating the hub's keys..."
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""BillBull Store Hub"""; Flags: runhidden waituntilterminated; Tasks: firewall
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""BillBull Store Hub"" dir=in action=allow protocol=TCP localport={#HubPort} profile=private program=""{app}\{#MyAppExeName}"""; Flags: runhidden waituntilterminated; Tasks: firewall; StatusMsg: "Adding the firewall rule..."
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\hub-task.ps1"" -Exe ""{app}\{#MyAppExeName}"" -DataDir ""{commonappdata}\BillBullStoreHub"""; Flags: runhidden waituntilterminated; Tasks: autostart; StatusMsg: "Starting the hub..."
Filename: "{win}\notepad.exe"; Parameters: """{app}\public-key.txt"""; Description: "Show the public key to paste into BillBull Retail"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\hub-task.ps1"" -Remove"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveTask"
Filename: "{sys}\taskkill.exe"; Parameters: "/F /T /IM {#MyAppExeName}"; Flags: runhidden waituntilterminated; RunOnceId: "StopHub"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""BillBull Store Hub"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveFirewall"

[UninstallDelete]
Type: files; Name: "{app}\public-key.txt"

[Code]
var
  NamePage: TInputQueryWizardPage;

function CleanName(Value: String): String;
begin
  Result := Trim(Value);
  StringChangeEx(Result, '"', '', True);
  StringChangeEx(Result, '%', '', True);
  if Result = '' then Result := GetComputerNameString;
end;

function HubName(Param: String): String;
var
  Given: String;
begin
  Given := ExpandConstant('{param:HUBNAME|}');
  if Given <> '' then Result := CleanName(Given)
  else Result := CleanName(NamePage.Values[0]);
end;

procedure InitializeWizard;
begin
  NamePage := CreateInputQueryPage(wpSelectTasks, 'Hub name',
    'How BillBull Retail and the tills will show this hub.',
    'Used only the first time; an existing hub keeps its name and keys.');
  NamePage.Add('Name:', False);
  NamePage.Values[0] := GetComputerNameString + ' hub';
end;

{ Stop the running hub before files are replaced; it writes every file atomically, so ending it is safe. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Exec(ExpandConstant('{sys}\schtasks.exe'), '/End /TN "BillBull Store Hub"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM {#MyAppExeName}', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Sleep(1000);
  Result := '';
end;
