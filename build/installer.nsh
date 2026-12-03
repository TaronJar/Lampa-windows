!macro customUnInstallSection

  Section /o "Удалить пользовательские данные Lampa (настройки и TorrServer)" SEC_DELETE_LAMPA_USER_DATA
    ; Electron stores this app's userData under %APPDATA%\\Lampa.
    ; Keep it by default; remove it only when the user selects this option.
    SetShellVarContext current
    RMDir /r "$APPDATA\\Lampa"
  SectionEnd

!macroend
