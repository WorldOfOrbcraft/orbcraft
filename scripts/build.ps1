$ErrorActionPreference = 'Stop'
$taskBun = (Get-Command bun).Source
$taskRtk = (Get-Command rtk).Source
$env:Path = @((Split-Path $taskBun), (Split-Path $taskRtk), "$env:SystemRoot\System32", "$env:SystemRoot") -join ';'
Set-Location (Split-Path $PSScriptRoot)
rtk proxy bun run build
exit $LASTEXITCODE
