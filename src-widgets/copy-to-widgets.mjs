// Copy the built widgets to widgets/sourceanalytix, where vis-2 loads them from (io-package.json common.visWidgets)
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';

const target = '../widgets/sourceanalytix';
if (existsSync(target)) {
    rmSync(target, { recursive: true });
}
mkdirSync(target, { recursive: true });
cpSync('build', target, { recursive: true, filter: source => !/(index\.html|mf-stats\.json|\.vite)$/.test(source) });
cpSync('img', `${target}/img`, { recursive: true });
console.log(`Copied widgets to ${target}`);
