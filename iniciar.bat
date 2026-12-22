@echo off
chcp 65001 >nul
cd /d "%~dp0"
title GLCORD
where node >nul 2>nul
if errorlevel 1 (
  echo Falta o Node.js. Baixe a versao LTS em https://nodejs.org e rode este arquivo de novo.
  pause
  exit /b 1
)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 (
  echo O seu Node.js e antigo. Instale a versao LTS atual em https://nodejs.org e rode este arquivo de novo.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Instalando. So acontece na primeira vez.
  call npm ci
  if errorlevel 1 (
    echo A instalacao falhou. Confira a internet e tente de novo.
    pause
    exit /b 1
  )
)
call npm start
pause
