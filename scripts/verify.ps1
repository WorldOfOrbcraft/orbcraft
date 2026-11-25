$ErrorActionPreference = 'Stop'
$taskNode = (Get-Command node).Source
$taskRtk = (Get-Command rtk).Source
# The host PATH exceeds cmd.exe's environment limit. Shorten only this process.
$env:Path = @((Split-Path $taskNode), (Split-Path $taskRtk), "$env:SystemRoot\System32", "$env:SystemRoot") -join ';'
Set-Location (Split-Path $PSScriptRoot)
rtk proxy npm.cmd run check
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
rtk proxy npm.cmd run test:e2e
exit $LASTEXITCODE
