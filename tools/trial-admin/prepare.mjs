import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Builds the trial admin page for the same GitHub Pages site as Pro Admin:
//   node tools/trial-admin/prepare.mjs <cricket-live>/trial-admin
const [destination] = process.argv.slice(2);
if (!destination) throw new Error('Pass the output directory for the GitHub Pages trial admin.');

const source = fileURLToPath(new URL('.', import.meta.url));
const output = resolve(destination);
await mkdir(output, { recursive: true });

const files = [
  ['../../src/live/mqtt.ts', 'mqtt.js'],
  ['../../src/live/brokers.ts', 'brokers.js'],
];
await Promise.all([
  ...['index.html', 'trial.js'].map((name) => copyFile(join(source, name), join(output, name))),
  ...files.map(async ([input, name]) => {
    const code = await readFile(join(source, input), 'utf8');
    const result = ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    });
    await writeFile(join(output, name), result.outputText);
  }),
]);
