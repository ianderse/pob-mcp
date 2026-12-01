import { promises as fs } from 'node:fs';
import path from 'node:path';
import { inflateSync, inflateRawSync } from 'node:zlib';

/** Filesystem boundary for a server restricted to one task's build store. */
async function confinedPath(root: string, requested: string, write = false): Promise<string> {
  const base = await fs.realpath(root);
  const target = path.resolve(base, requested);
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error('Path outside task build directory');
  const parts = path.relative(base, target).split(path.sep).filter(Boolean);
  let current = base;
  for (const part of parts) {
    current = path.join(current, part);
    try {
      if ((await fs.lstat(current)).isSymbolicLink()) throw new Error('Symlinks are not supported in task build storage');
    } catch (error) {
      if (write && (error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
  }
  return target;
}

function relativeName(value: unknown, field: string, allowRoot = false): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000 || /[\0\r\n\\]/.test(value)
    || path.isAbsolute(value) || /^[A-Za-z]:/.test(value)
    || value.split('/').includes('..')) throw new Error(`Invalid ${field}: use a relative path inside the task build directory`);
  const name = path.posix.normalize(value);
  if (!allowRoot && (name === '.' || name.endsWith('/'))) throw new Error(`Invalid ${field}: a filename is required`);
  return name;
}

function buildName(value: unknown, field: string): string {
  const name = relativeName(value, field);
  const extension = path.extname(name);
  if (extension && extension.toLowerCase() !== '.xml') throw new Error(`Invalid ${field}: only PoB XML files are supported`);
  return extension ? name.slice(0, -extension.length) + '.xml' : name + '.xml';
}

async function readBuild(root: string, relative: string): Promise<void> {
  const file = await confinedPath(root, relative);
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 4_000_000) throw new Error('Build must be an XML file no larger than 4 MB');
}

async function writePath(root: string, relative: string): Promise<string> {
  // realpath alone cannot distinguish a nonexistent file from a dangling link.
  // Check existing path components before the server is allowed to create files.
  let prefix = '';
  for (const component of relative.split(path.sep)) {
    prefix = path.join(prefix, component);
    try {
      if ((await fs.lstat(path.join(root, prefix))).isSymbolicLink()) throw new Error('Symlinks are not supported in task build storage');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') break;
      throw error;
    }
  }
  return confinedPath(root, relative, true);
}

/** Server-generated descendants also need checking: its own sanitizer is lexical only. */
async function noSymlinks(root: string, relative: string): Promise<void> {
  const file = await writePath(root, relative);
  let stat;
  try { stat = await fs.lstat(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  if (stat.isSymbolicLink()) throw new Error('Symlinks are not supported in task build storage');
  if (stat.isDirectory()) {
    for (const entry of await fs.readdir(file)) await noSymlinks(root, path.join(relative, entry));
  }
}

/** Bind all filesystem-capable PoB operations to one topic's private build store. */
export async function prepareTaskArguments(name: string, supplied: Record<string, unknown>, buildRoot: string): Promise<Record<string, unknown>> {
  const root = await fs.realpath(buildRoot);
  const args = { ...supplied };

  if (name === 'lua_import_code') {
    // Keep the task import bound even when the configured MCP predates its own guard.
    if (typeof args.code !== 'string' || Buffer.byteLength(args.code, 'utf8') > 4_000_000) {
      throw new Error('Invalid import code: supply a PoB code no larger than 4 MB');
    }
    const code = args.code.trim();
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(code) || code.length % 4 === 1) {
      throw new Error('Invalid import code: expected a base64 PoB code, not a URL or XML');
    }
    const compressed = Buffer.from(code.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    try {
      inflateSync(compressed, { maxOutputLength: 4_000_000 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw new Error('Decoded PoB build exceeds 4 MB');
      try { inflateRawSync(compressed, { maxOutputLength: 4_000_000 }); }
      catch (rawError) {
        if ((rawError as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw new Error('Decoded PoB build exceeds 4 MB');
        throw new Error('Invalid import code: decompression failed');
      }
    }
    args.code = code;
  }
  if (name === 'lua_load_build') {
    const fromFile = args.build_name !== undefined, fromXml = args.build_xml !== undefined;
    if (fromFile === fromXml) throw new Error('Supply exactly one task build_name or build_xml');
    if (fromXml && (typeof args.build_xml !== 'string' || !args.build_xml.trim()
      || Buffer.byteLength(args.build_xml, 'utf8') > 4_000_000)) throw new Error('Invalid build_xml: supply task XML no larger than 4 MB');
  }
  if (name === 'lua_reload_build' && args.build_name === undefined) {
    throw new Error('lua_reload_build requires an explicit task build_name');
  }

  for (const field of ['build_name', 'build1', 'build2']) {
    if (args[field] === undefined) continue;
    const relative = buildName(args[field], field);
    args[field] = relative;
    if (field === 'build_name' && ['lua_save_build', 'restore_snapshot', 'list_snapshots'].includes(name)) {
      const target = await writePath(root, relative);
      if (name === 'lua_save_build') await fs.mkdir(path.dirname(target), { recursive: true });
    } else await readBuild(root, relative);
  }

  if (name === 'export_build') {
    const directory = relativeName(args.output_directory ?? 'exports', 'output_directory', true);
    const outputName = buildName(args.output_name, 'output_name');
    const destination = path.join(directory, outputName);
    const output = await writePath(root, destination);
    // Validate the server's chosen root independently of the final filename.
    await writePath(root, directory);
    await fs.mkdir(path.dirname(output), { recursive: true });
    args.output_directory = directory;
    args.output_name = outputName;
  }

  if (['snapshot_build', 'list_snapshots', 'restore_snapshot', 'save_tree'].includes(name)) {
    if (typeof args.build_name !== 'string') throw new Error('build_name is required');
    // PoB keys snapshot subdirectories by the complete relative build filename.
    await noSymlinks(root, path.join('.pob-mcp', 'snapshots', args.build_name));
    // The server also reads legacy snapshot folders without the XML suffix.
    await noSymlinks(root, path.join('.pob-mcp', 'snapshots', args.build_name.slice(0, -4)));
  }
  if (['save_config_preset', 'load_config_preset', 'list_config_presets'].includes(name)) {
    await noSymlinks(root, '.pob-mcp-presets');
    if (name !== 'list_config_presets') {
      const preset = relativeName(args.name, 'preset name');
      // Presets are named values, not a second nested filesystem namespace.
      if (preset.includes('/') || preset === '..') throw new Error('Preset name must be a single filename');
      const relative = path.join('.pob-mcp-presets', preset + '.json');
      if (name === 'load_config_preset') await confinedPath(root, relative);
      else await writePath(root, relative);
      args.name = preset;
    }
  }
  // Recursive listing and file watching must not follow pre-existing links.
  if (name === 'list_builds' || name === 'start_watching') await noSymlinks(root, '.');
  return args;
}

