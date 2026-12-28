# Runs every contract test. The groups run side by side after one compile. Needs internet.
$env:Path = "C:\Program Files\Git\cmd;$env:USERPROFILE\.foundry\bin;$env:Path"
$dir = $PSScriptRoot
Push-Location $dir
forge build --quiet
if ($LASTEXITCODE) { Pop-Location; "COMPILE FAILED"; exit 1 }
$head = [int64](cast block-number --rpc-url https://rpc.mainnet.chain.robinhood.com)
Pop-Location
if (-not $head) { "NO CONNECTION TO ROBINHOOD CHAIN"; exit 1 }
$run = { param($d, $match, $block) Set-Location $d; $env:FORK_BLOCK = $block; forge test -vv --match-path $match; "exit=$LASTEXITCODE" }
# One group for all fork tests, so that they share one download.
$groups = 'test/PqSmoke.t.sol', 'test/WithyBasket.t.sol', 'test/WithyBasket.invariant.t.sol',
    'test/TestnetDeployment.t.sol', 'test/Knot.t.sol', 'test/Knot.reentrancy.t.sol', 'test/Knot.invariant.t.sol', 'test/*.fork.t.sol'
$jobs = foreach ($g in $groups) { Start-Job -Name $g -ScriptBlock $run -ArgumentList $dir, $g, ($head - 20) }
$jobs | Wait-Job -Timeout 280 | Out-Null
$bad = 0
foreach ($j in $jobs) {
    $out = @(Receive-Job $j)
    $ok = ($j.State -eq 'Completed') -and ($out -contains 'exit=0')
    if (-not $ok) { $bad++ }
    "######## $($j.Name): $(if ($ok) { 'OK' } else { "FAILED ($($j.State))" })"
    $out
    Remove-Job $j -Force
}
if ($bad) { "$bad GROUP(S) FAILED"; exit 1 } else { "ALL GROUPS PASSED" }