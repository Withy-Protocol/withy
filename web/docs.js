// Lists the contracts that config.js names, so the docs always match the terminal.
const cfg = window.WITHY_CONFIG, table = document.getElementById('addresses');
document.getElementById('network').textContent = cfg ? `${cfg.chainName}, chain ID ${cfg.chainId}.` : 'The addresses appear here at launch.';
if (cfg) for (const [name, key] of [['Basket contract (not the $WITHY coin)', 'basket'], ['Router', 'router'], ['Vault factory', 'knots'], ['Vault code', 'implementation'], ['ML-DSA verifier', 'mldsa'], ['SLH-DSA verifier', 'slhdsa']]) {
  const row = table.insertRow(), a = document.createElement('a');
  row.insertCell().textContent = name;
  Object.assign(a, { className: 'addr', textContent: cfg.contracts[key], href: `${cfg.explorer}/address/${cfg.contracts[key]}`, target: '_blank', rel: 'noopener noreferrer' });
  row.insertCell().append(a);
}
