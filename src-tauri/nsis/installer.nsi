; Kurogane bootstrapper.
;
; This installer shows no UI of its own: it extracts the app payload to a temp
; folder and starts `kurogane-app.exe --setup` (or the updater's silent setup), which
; renders the setup window with the app's own design. The installed app owns the
; uninstall entry, so no NSIS uninstaller is generated.
Target {{installer_target}}
Unicode {{unicode}}
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2

!if "{{compression}}" == "none"
  SetCompress off
!else
  SetCompressor /SOLID "{{compression}}"
!endif

{{#if signed_plugins_path}}
!addplugindir "{{signed_plugins_path}}"
{{else}}
{{#each additional_plugins_paths}}
!addplugindir "{{this}}"
{{/each}}
{{/if}}

!include MUI2.nsh
!include FileFunc.nsh
!include x64.nsh
!include WordFunc.nsh

!define PRODUCTNAME "{{product_name}}"
!define VERSION "{{version}}"
!define VERSIONWITHBUILD "{{version_with_build}}"
!define MAINBINARYNAME "{{main_binary_name}}"
!define MAINBINARYSRCPATH "{{main_binary_path}}"
!define OUTFILE "{{out_file}}"
!define INSTALLERICON "{{installer_icon}}"
!define COPYRIGHT "{{copyright}}"
!define INSTALLWEBVIEW2MODE "{{install_webview2_mode}}"
!define WEBVIEW2INSTALLERARGS "{{webview2_installer_args}}"
!define WEBVIEW2BOOTSTRAPPERPATH "{{webview2_bootstrapper_path}}"
!define WEBVIEW2INSTALLERPATH "{{webview2_installer_path}}"
!define MINIMUMWEBVIEW2VERSION "{{minimum_webview2_version}}"

Name "${PRODUCTNAME}"
OutFile "${OUTFILE}"
BrandingText "${COPYRIGHT}"
RequestExecutionLevel user
SilentInstall silent

VIProductVersion "${VERSIONWITHBUILD}"
VIAddVersionKey "ProductName" "${PRODUCTNAME}"
VIAddVersionKey "FileDescription" "${PRODUCTNAME} setup"
VIAddVersionKey "LegalCopyright" "${COPYRIGHT}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!if "${INSTALLERICON}" != ""
  !define MUI_ICON "${INSTALLERICON}"
!endif

; The WebView2 include reads this flag and the language strings below.
Var UpdateMode

{{#each languages}}
!insertmacro MUI_LANGUAGE "{{this}}"
{{/each}}
{{#each language_files}}
  !include "{{this}}"
{{/each}}

Function .onInit
  ${GetOptions} $CMDLINE "/UPDATE" $UpdateMode
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}
FunctionEnd

; Sections run in declaration order, so WebView2 installs before the payload runs.
!include "webview2.nsh"

Section
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\payload"
  File "${MAINBINARYSRCPATH}"
  {{#each resources_dirs}}
    CreateDirectory "$PLUGINSDIR\payload\\{{this}}"
  {{/each}}
  {{#each resources}}
    File /a "/oname={{this.[1]}}" "{{no-escape @key}}"
  {{/each}}
  {{#each binaries}}
    File /a "/oname={{this}}" "{{no-escape @key}}"
  {{/each}}

  ; Forward the installer flags the Tauri updater passes.
  StrCpy $0 ""
  ${GetOptions} $CMDLINE "/S" $1
  ${IfNot} ${Errors}
    StrCpy $0 "$0 --silent"
  ${EndIf}
  ${GetOptions} $CMDLINE "/P" $1
  ${IfNot} ${Errors}
    StrCpy $0 "$0 --silent"
  ${EndIf}
  ${GetOptions} $CMDLINE "/UPDATE" $1
  ${IfNot} ${Errors}
    StrCpy $0 "$0 --silent"
  ${EndIf}
  ${GetOptions} $CMDLINE "/R" $1
  ${IfNot} ${Errors}
    StrCpy $0 "$0 --launch"
  ${EndIf}

  ExecWait '"$PLUGINSDIR\payload\${MAINBINARYNAME}.exe" --setup --payload "$PLUGINSDIR\payload" $0' $2
  SetErrorLevel $2
SectionEnd
