@echo off
setlocal

set "TASK=%~1"
if "%TASK%"=="" set "TASK=build"

set "JAVA_HOME=%JAVA_HOME%"
if "%JAVA_HOME%"=="" if exist "C:\Program Files\Android\Android Studio\jbr" set "JAVA_HOME=C:\Program Files\Android\Android Studio\jbr"
if "%JAVA_HOME%"=="" if exist "%LOCALAPPDATA%\Programs\Eclipse Adoptium\jdk-17" set "JAVA_HOME=%LOCALAPPDATA%\Programs\Eclipse Adoptium\jdk-17"
if not exist "%JAVA_HOME%\bin\java.exe" (
  echo JDK 17 / Android Studio JBR not found.
  echo Set JAVA_HOME to an installed JDK 17 directory, or pass it to the PowerShell script.
  exit /b 1
)

set "ANDROID_HOME=%ANDROID_HOME%"
if "%ANDROID_HOME%"=="" set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
if not exist "%ANDROID_HOME%\platform-tools" if exist "C:\Android\Sdk" set "ANDROID_HOME=C:\Android\Sdk"
if not exist "%ANDROID_HOME%\platform-tools" (
  echo Android SDK not found at "%ANDROID_HOME%"
  exit /b 1
)

set "ANDROID_SDK_ROOT=%ANDROID_HOME%"
set "NDK_HOME=%ANDROID_HOME%\ndk\27.2.12479018"
set "PATH=%JAVA_HOME%\bin;%ANDROID_HOME%\platform-tools;%ANDROID_HOME%\cmdline-tools\latest\bin;%PATH%"

cd /d "%~dp0.."

if /i "%TASK%"=="env" (
  echo JAVA_HOME=%JAVA_HOME%
  echo ANDROID_HOME=%ANDROID_HOME%
  echo NDK_HOME=%NDK_HOME%
  exit /b 0
)

where pwsh.exe >nul 2>&1
if errorlevel 1 (
  echo PowerShell 7 was not found; installing/running the PowerShell script requires pwsh.
  exit /b 1
)

if /i "%TASK%"=="build" (
  pwsh.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0android-build.ps1" -Task build -Release -JavaHome "%JAVA_HOME%" -AndroidHome "%ANDROID_HOME%"
) else (
  pwsh.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0android-build.ps1" -Task %TASK% -JavaHome "%JAVA_HOME%" -AndroidHome "%ANDROID_HOME%"
)
exit /b %ERRORLEVEL%
