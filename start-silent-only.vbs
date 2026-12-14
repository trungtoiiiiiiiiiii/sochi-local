' Tu dong khoi dong SoChi Local chay ngam khi mo Windows (khong hien cua so CMD, khong tu mo trinh duyet)
Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
AppDir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = AppDir

' Chi khoi dong neu cong 3456 chua co tien trinh lang nghe
Dim checkCmd, rc
checkCmd = "powershell -NoProfile -WindowStyle Hidden -Command ""if (Get-NetTCPConnection -LocalPort 3456 -State Listen -ErrorAction SilentlyContinue) { exit 1 } else { exit 0 }"""
rc = WshShell.Run(checkCmd, 0, True)
If rc = 0 Then
  WshShell.Run "cmd /c node server/index.js", 0, False
End If
