Unicode true
Name "DayFlow Messenger"
OutFile "DayFlow-Native-Windows-Setup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\DayFlow Messenger"
Icon "assets\icon.ico"
Page directory
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
Section
  SetOutPath "$INSTDIR"
  File "target\x86_64-pc-windows-msvc\release\dayflow-native.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\DayFlow Messenger.lnk" "$INSTDIR\dayflow-native.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DayFlowMessenger" "DisplayName" "DayFlow Messenger"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DayFlowMessenger" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
  Delete "$SMPROGRAMS\DayFlow Messenger.lnk"
  Delete "$INSTDIR\dayflow-native.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DayFlowMessenger"
SectionEnd
