$runner = Join-Path $PSScriptRoot '../../scripts/e2e.ps1'
& $runner tests/e2e/perf.spec.ts tests/e2e/engines-perf.spec.ts --workers=1 @args
exit $LASTEXITCODE
