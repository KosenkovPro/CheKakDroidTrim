; The Tauri bundle marker is written just before packaging. Its wall-clock
; timestamp varies even if the application bytes match.
!macro NSIS_HOOK_PREINSTALL
  SetDateSave off
!macroend
