; Script personalizado de NSIS para Luma (Instalación completa vs. Versión portable)
; Incluido por electron-builder mediante build.nsis.include = "build/installer.nsh"

!ifndef BUILD_UNINSTALLER
  Var /GLOBAL IsPortable

  !macro customInit
    StrCpy $IsPortable "0"

    ; En modo silencioso (/S) se usa instalación completa por defecto
    ${IfNot} ${Silent}
      MessageBox MB_YESNO|MB_ICONQUESTION \
        "¿Cómo deseas instalar ${PRODUCT_NAME}?$\r$\n$\r$\n• Sí = Instalación completa (accesos directos, desinstalador y datos en AppData)$\r$\n• No = Versión portable (sin accesos directos ni desinstalador; datos junto al ejecutable)" \
        /SD IDYES IDYES _luma_install_full IDNO _luma_install_portable

      _luma_install_portable:
        StrCpy $IsPortable "1"
        ; Sugerir carpeta portable por defecto (modificable en la pantalla siguiente)
        StrCpy $INSTDIR "$DESKTOP\${PRODUCT_FILENAME}-Portable"
        Goto _luma_init_done

      _luma_install_full:
        StrCpy $IsPortable "0"

      _luma_init_done:
    ${EndIf}
  !macroend

  !macro customInstall
    ${If} $IsPortable == "1"
      ; 1. Crear marcador portable.flag y carpeta de datos local junto al ejecutable
      FileOpen $0 "$INSTDIR\portable.flag" w
      FileWrite $0 "portable=1$\r$\n"
      FileClose $0
      CreateDirectory "$INSTDIR\data"

      ; 2. Eliminar accesos directos del Escritorio y Menú Inicio creados por el instalador base
      ${If} ${FileExists} "$newDesktopLink"
        WinShell::UninstShortcut "$newDesktopLink"
        Delete "$newDesktopLink"
      ${EndIf}
      Delete "$DESKTOP\${PRODUCT_FILENAME}.lnk"

      ${If} ${FileExists} "$newStartMenuLink"
        WinShell::UninstShortcut "$newStartMenuLink"
        Delete "$newStartMenuLink"
      ${EndIf}
      Delete "$SMPROGRAMS\${PRODUCT_FILENAME}.lnk"
      !ifdef MENU_FILENAME
        RMDir "$SMPROGRAMS\${MENU_FILENAME}"
      !endif
      System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'

      ; 3. Eliminar el desinstalador y archivos auxiliares de instalación
      Delete "$INSTDIR\Uninstall ${PRODUCT_FILENAME}.exe"
      Delete "$INSTDIR\uninstallerIcon.ico"
      !ifdef APP_INSTALLER_STORE_FILE
        Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
      !endif

      ; 4. Eliminar claves de registro (no aparecerá en "Aplicaciones instaladas")
      DeleteRegKey SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}"
      !ifdef UNINSTALL_REGISTRY_KEY_2
        DeleteRegKey SHCTX "${UNINSTALL_REGISTRY_KEY_2}"
      !endif
      DeleteRegKey SHCTX "${INSTALL_REGISTRY_KEY}"

      ; 5. Asegurar que "Ejecutar Luma" al finalizar apunte al .exe portable (no al acceso directo borrado)
      StrCpy $launchLink "$INSTDIR\${PRODUCT_FILENAME}.exe"
    ${EndIf}
  !macroend
!endif
