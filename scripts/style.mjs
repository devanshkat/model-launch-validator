// Deterministic TypeScript AST printer used because Prettier/ESLint are unavailable here.
import ts from 'typescript';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const write = process.argv.includes('--write');
let failures = 0;
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (/\.(ts|mjs)$/.test(path)) {
      const old = readFileSync(path, 'utf8');
      const source = ts.createSourceFile(path, old, ts.ScriptTarget.Latest, true);
      function mark(node) {
        if (ts.isBlock(node) && node.statements.length) node.multiLine = true;
        if (ts.isObjectLiteralExpression(node) && node.properties.length >= 5) node.multiLine = true;
        ts.forEachChild(node, mark);
      }
      mark(source);
      const next = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed }).printFile(source);
      if (source.parseDiagnostics.length) throw new Error('Syntax error in ' + path);
      if (old !== next) {
        if (write) writeFileSync(path, next);
        else { console.error('Formatting differs:', path); failures++; }
      }
    }
  }
}
for (const dir of ['src', 'tests']) walk(dir);
if (failures) process.exitCode = 1;
