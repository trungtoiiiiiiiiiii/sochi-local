' Khoi dong SoChi Local chay ngam khong hien cua so den CMD
Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
AppDir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = AppDir
WshShell.Run "cmd /c node server/index.js", 0, False
WScript.Sleep 1200
WshShell.Run "http://localhost:3456", 1, False
