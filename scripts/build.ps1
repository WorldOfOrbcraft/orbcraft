$ErrorActionPreference = 'Stop'
$taskNode = (Get-Command node).Source
$taskRtk = (Get-Command rtk).Source
$env:Path = @((Split-Path $taskNode), (Split-Path $taskRtk), "$env:SystemRoot\System32", "$env:SystemRoot") -join ';'
Set-Location (Split-Path $PSScriptRoot)
rtk proxy npm.cmd run build
exit $LASTEXITCODE
