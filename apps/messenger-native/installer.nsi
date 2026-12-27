Unicode true
Name "DayFlow Messenger"
Caption "DayFlow Messenger"
UninstallCaption "DayFlow Messenger"
OutFile "DayFlow-Messenger-Windows-Setup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\DayFlow Messenger"
Icon "assets\icon.ico"
UninstallIcon "assets\icon.ico"
; A signed build passes SIGN so that the uninstaller NSIS generates is signed too.
!ifdef SIGN
!uninstfinalize '${SIGN} "%1"' = 0
!endif
Page directory
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
Section
  SetOutPath "$INSTDIR"
  File "/oname=DayFlow Messenger.exe" "target\x86_64-pc-windows-msvc\release\dayflow-native.exe"
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DayFlowMessenger" "UninstallString"
  StrCmp $0 '"$INSTDIR\Uninstall.exe"' 0 +2
  Delete "$INSTDIR\dayflow-native.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\DayFlow Messenger.lnk" "$INSTDIR\DayFlow Messenger.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DayFlowMessenger" "DisplayName" "DayFlow Messenger"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DayFlowMessenger" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DayFlowMessenger" "DisplayIcon" "$INSTDIR\DayFlow Messenger.exe"
SectionEnd
Section "Uninstall"
  Delete "$SMPROGRAMS\DayFlow Messenger.lnk"
  Delete "$INSTDIR\DayFlow Messenger.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DayFlowMessenger"
SectionEnd
