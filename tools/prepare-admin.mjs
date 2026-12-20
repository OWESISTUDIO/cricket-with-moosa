import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Keep the source imports resolvable in the repo and rewrite every local
// dependency to a real .js file next to the entry point on GitHub Pages.
export async function prepareAdmin(url, entry, destination) {
  if (!destination) throw new Error('Pass the output directory for the GitHub Pages admin.');
  const source = dirname(fileURLToPath(url));
  const output = resolve(destination);
  await mkdir(output, { recursive: true });
  const files = new Map([
    [join(source, entry), entry],
    [resolve(source, '../../src/live/mqtt.ts'), 'mqtt.js'],
    [resolve(source, '../../src/live/brokers.ts'), 'brokers.js'],
    [resolve(source, '../../src/live/inputLimits.ts'), 'inputLimits.js'],
  ]);
  if (entry === 'admin.js') files.set(resolve(source, '../../src/pro/publicConfig.ts'), 'config.js');
  await copyFile(join(source, 'index.html'), join(output, 'index.html'));
  for (const [file, name] of files) {
    const sourceText = await readFile(file, 'utf8');
    const js = file.endsWith('.ts') ? ts.transpileModule(sourceText, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    }).outputText : sourceText;
    const browser = js.replace(/^(import\s+.*?\s+from\s+)['"](\.[^'"]+)['"]/gm, (_, prefix, path) => {
      const target = files.get(resolve(dirname(file), path + '.ts'));
      if (!target) throw new Error('Missing admin dependency ' + path);
      return prefix + "'./" + target + "'";
    });
    await writeFile(join(output, name), browser);
  }
}
