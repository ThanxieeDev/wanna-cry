'use strict';

// Build a deployment-only copy of the bot. Original source remains readable in
// the private development repository; Render runs only the obfuscated dist tree.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const JavaScriptObfuscator = require('javascript-obfuscator');

const root = path.resolve(__dirname, '..');
const sourceRoot = path.join(root, 'src');
const outputRoot = path.join(root, 'dist');
const outputSource = path.join(outputRoot, 'src');

const obfuscationOptions = {
  compact: true,
  simplify: true,
  target: 'node',
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  renameProperties: false,
  transformObjectKeys: false,
  stringArray: true,
  stringArrayThreshold: 0.7,
  stringArrayEncoding: ['base64'],
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayIndexShift: true,
  stringArrayWrappersCount: 1,
  stringArrayWrappersType: 'function',
  stringArrayWrappersChainedCalls: true,
  splitStrings: true,
  splitStringsChunkLength: 10,
  numbersToExpressions: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  selfDefending: false,
  disableConsoleOutput: false,
  sourceMap: false,
  unicodeEscapeSequence: false
};

async function walk(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(absolute));
    else if (entry.isFile()) files.push(absolute);
  }
  return files;
}

async function main() {
  await fs.rm(outputRoot, { recursive: true, force: true });
  await fs.mkdir(outputSource, { recursive: true });
  await fs.cp(sourceRoot, outputSource, { recursive: true });
  await fs.copyFile(path.join(root, 'package.json'), path.join(outputRoot, 'package.json'));
  const assetsRoot = path.join(root, 'assets');
  try { await fs.access(assetsRoot); await fs.cp(assetsRoot, path.join(outputRoot, 'assets'), { recursive: true }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }

  const files = await walk(outputSource);
  const manifest = [];
  for (const file of files) {
    if (path.extname(file) !== '.js') continue;
    const original = await fs.readFile(file, 'utf8');
    const obfuscated = JavaScriptObfuscator.obfuscate(original, obfuscationOptions).getObfuscatedCode();
    // Syntax-check generated JavaScript before recording it in the release.
    new (require('node:vm').Script)(obfuscated, { filename: path.relative(outputRoot, file) });
    await fs.writeFile(file, obfuscated, 'utf8');
    manifest.push({
      file: path.relative(outputRoot, file).split(path.sep).join('/'),
      sha256: crypto.createHash('sha256').update(obfuscated).digest('hex'),
      bytes: Buffer.byteLength(obfuscated)
    });
  }
  if (!manifest.length) throw new Error('Release build found no JavaScript files to obfuscate.');
  await fs.writeFile(path.join(outputRoot, 'release-manifest.json'), JSON.stringify({
    product: 'WANNA-CRY THANXIEE',
    version: require(path.join(root, 'package.json')).version,
    builtAt: new Date().toISOString(),
    obfuscatedFiles: manifest.length,
    files: manifest
  }, null, 2));
  process.stdout.write(`Release build ready: ${manifest.length} JavaScript files obfuscated; source maps disabled.\n`);
}

main().catch(error => {
  process.stderr.write(`Release build failed: ${error.stack || error.message}\n`);
  process.exitCode = 1;
});
