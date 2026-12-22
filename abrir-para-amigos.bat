@echo off
chcp 65001 >nul
title GLCORD - link para os amigos
set TS=tailscale
where tailscale >nul 2>nul || set TS="%ProgramFiles%\Tailscale\tailscale.exe"
%TS% version >nul 2>nul
if errorlevel 1 (
  echo Falta o Tailscale. Baixe em https://tailscale.com/download, entre com a sua conta e rode este arquivo de novo.
  pause
  exit /b 1
)
echo Na primeira vez aparece um link do Tailscale: abra, aceite e espere.
echo.
%TS% funnel --bg 3000
echo.
echo O endereco https://...ts.net acima e o do seu GLCORD. Mande para os amigos.
echo O GLCORD precisa estar aberto (iniciar.bat) para o endereco funcionar.
echo Para fechar para a internet:  tailscale funnel reset
pause
