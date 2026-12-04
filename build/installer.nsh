!include "nsDialogs.nsh"

!macro preInit
  ReadRegStr $1 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $1 == ""
    StrCpy $1 "$LOCALAPPDATA\Programs\Lampa-Windows"
  ${Else}
    ; Expand environment variables in a previously saved install path.
    ; This repairs stale entries that still contain %LOCALAPPDATA%.
    ExpandEnvStrings $1 "$1"
  ${EndIf}
  WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$1"
!macroend

!ifdef BUILD_UNINSTALLER

Var DeleteUserDataCheckbox
Var DeleteUserData

!macro customUnWelcomePage
  UninstPage custom un.UserDataPageCreate un.UserDataPageLeave
!macroend

Function un.UserDataPageCreate
  nsDialogs::Create 1018
  Pop $0

  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 24u "Дополнительно можно удалить все пользовательские данные приложения:"
  Pop $1

  ${NSD_CreateCheckbox} 0 34u 100% 18u "Удалить пользовательские данные Lampa"
  Pop $DeleteUserDataCheckbox

  nsDialogs::Show
FunctionEnd

Function un.UserDataPageLeave
  ${NSD_GetState} $DeleteUserDataCheckbox $0
  StrCpy $DeleteUserData "0"
  ${If} $0 == 1
    StrCpy $DeleteUserData "1"
  ${EndIf}
FunctionEnd

!macro customUnInstall
  ${If} $DeleteUserData == "1"
    SetShellVarContext current
    RMDir /r "$APPDATA\Lampa-Windows"
  ${EndIf}
!macroend

!endif
