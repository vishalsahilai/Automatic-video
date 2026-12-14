param([string]$TestScript='scripts/test-flow-studio.cjs')
$ErrorActionPreference = 'Stop'
$studio = Split-Path $PSScriptRoot -Parent
$engine = 'C:\Users\sahil\Downloads\money-atlas-editor-main\money-atlas-editor-main'
$testRoot = Join-Path $studio ('test-results\flow-ui-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path (Join-Path $testRoot 'workspace\FLOW_OFFLINE\input\images') -Force | Out-Null
New-Item -ItemType Junction -Path (Join-Path $testRoot 'src') -Target (Join-Path $engine 'src') | Out-Null
New-Item -ItemType Junction -Path (Join-Path $testRoot 'venv') -Target (Join-Path $engine 'venv') | Out-Null
Copy-Item -LiteralPath (Join-Path $engine 'assets\flow-references\alex-original.png') -Destination (Join-Path $testRoot 'reference.png')
@{ provider='replay'; fixtures=(Join-Path $engine 'tests\fixtures\flow'); default_project_url='https://flow.google.com/project/offline-test'; reference_images=@((Join-Path $testRoot 'reference.png')) } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $testRoot 'flow-provider.json')
@('MONEY_ATLAS_WORKSPACE=workspace','TTS_ENABLED=false','SLACK_NOTIFICATIONS_ENABLED=false','SLACK_PROGRESS_ENABLED=false') | Set-Content -LiteralPath (Join-Path $testRoot '.env')
$env:ATLAS_FLOW_OFFLINE_TEST = $testRoot
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$testRoot | Set-Content -LiteralPath (Join-Path $studio 'test-results\latest-flow-ui-test.txt')
$process = Start-Process -FilePath (Join-Path $studio 'node_modules\electron\dist\electron.exe') -ArgumentList $TestScript -WorkingDirectory $studio -WindowStyle Hidden -RedirectStandardOutput (Join-Path $testRoot 'electron-stdout.txt') -RedirectStandardError (Join-Path $testRoot 'electron-stderr.txt') -PassThru
$process.WaitForExit()
Write-Output "Test directory: $testRoot"
if ($process.ExitCode -ne 0) {
    Get-Content -LiteralPath (Join-Path $testRoot $(if($TestScript -like '*autonomous*'){'autonomous-ui-error.txt'}else{'ui-error.txt'})) -ErrorAction SilentlyContinue
    Get-Content -LiteralPath (Join-Path $testRoot 'electron-stderr.txt') -Tail 10
    exit 1
}
Get-Content -LiteralPath (Join-Path $testRoot $(if($TestScript -like '*autonomous*'){'autonomous-ui-results.json'}else{'ui-results.json'}))
