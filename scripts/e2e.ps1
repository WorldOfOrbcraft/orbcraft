param([Parameter(ValueFromRemainingArguments=$true)][string[]]$TestArguments)
$ErrorActionPreference = 'Stop'
$taskNode = (Get-Command node).Source
$taskRtk = (Get-Command rtk).Source
$env:Path = @((Split-Path $taskNode), (Split-Path $taskRtk), "$env:SystemRoot\System32", "$env:SystemRoot") -join ';'
Set-Location (Split-Path $PSScriptRoot)
rtk proxy node node_modules/@playwright/test/cli.js test @TestArguments
exit $LASTEXITCODE
