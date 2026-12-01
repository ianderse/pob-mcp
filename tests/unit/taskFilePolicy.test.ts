import { afterEach, describe, expect, it } from '@jest/globals';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateSync, deflateRawSync } from 'node:zlib';
import { prepareTaskArguments } from '../../src/server/taskFilePolicy';
import { BuildService } from '../../src/services/buildService';
import { BuildExportService } from '../../src/services/buildExportService';

const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });
async function fixture() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'boe2-pob-policy-'))); temporary.push(root);
  const builds = path.join(root, 'builds'); await fs.mkdir(builds);
  await fs.writeFile(path.join(builds, 'baseline.xml'), '<PathOfBuilding/>');
  return { root, builds, call: (name: string, args: Record<string, unknown>) => prepareTaskArguments(name, args, builds) };
}

describe('task-scoped PoB capabilities', () => {
  it('supports save, filename reload and paired comparisons', async () => {
    const { builds, call } = await fixture();
    expect(await call('lua_save_build', { build_name: 'variants/changed.XML' })).toEqual({ build_name: 'variants/changed.xml' });
    expect((await fs.stat(path.join(builds, 'variants'))).isDirectory()).toBe(true);
    expect(await call('lua_load_build', { build_name: 'baseline' })).toEqual({ build_name: 'baseline.xml' });
    expect(await call('lua_reload_build', { build_name: 'baseline.xml' })).toEqual({ build_name: 'baseline.xml' });
    expect(await call('compare_builds', { build1: 'baseline', build2: 'baseline.xml' })).toEqual({ build1: 'baseline.xml', build2: 'baseline.xml' });
  });

  it('requires unambiguous XML or file loading, and explicit filenames for reload', async () => {
    const { call } = await fixture();
    const xml = '<PathOfBuilding/>';
    expect(await call('lua_load_build', { build_xml: xml, name: 'Topic input' })).toEqual({ build_xml: xml, name: 'Topic input' });
    for (const args of [{}, { build_name: 'baseline', build_xml: xml }]) await expect(call('lua_load_build', args)).rejects.toThrow('exactly one');
    for (const value of ['', null, 'x'.repeat(4_000_001)]) await expect(call('lua_load_build', { build_xml: value })).rejects.toThrow('Invalid build_xml');
    await expect(call('lua_reload_build', {})).rejects.toThrow('explicit');
  });

  it('accepts native import codes and rejects invalid or oversized payloads before forwarding', async () => {
    const { call } = await fixture();
    for (const compress of [deflateSync, deflateRawSync]) {
      const code = compress('<PathOfBuilding><Build level="42"/></PathOfBuilding>').toString('base64url');
      const args = { code: ` ${code}\n`, name: 'Topic import' };
      expect(await call('lua_import_code', args)).toEqual({ code, name: 'Topic import' });
      expect(args.code).toBe(` ${code}\n`);
      const oversized = compress('x'.repeat(4_000_001)).toString('base64url');
      await expect(call('lua_import_code', { code: oversized })).rejects.toThrow('4 MB');
    }
    for (const code of [null, '', 'https://pobb.in/example', '<PathOfBuilding/>', 'not-a-valid-import-code']) {
      await expect(call('lua_import_code', { code })).rejects.toThrow(/Invalid import code/);
    }
    await expect(call('lua_import_code', { code: 'A'.repeat(4_000_001) })).rejects.toThrow('4 MB');
  });

  it('blocks traversal, absolute paths, non-XML files and cross-topic reads', async () => {
    const { root, builds, call } = await fixture();
    await fs.writeFile(path.join(root, 'private.xml'), 'private');
    for (const file of ['../private.xml', '/tmp/private.xml', 'C:\\private.xml', 'nested\\..\\private.xml', 'secret.json']) {
      await expect(call('lua_save_build', { build_name: file })).rejects.toThrow(/relative|XML/);
      await expect(call('analyze_build', { build_name: file })).rejects.toThrow(/relative|XML/);
    }
    await fs.symlink(root, path.join(builds, 'escape'));
    await expect(call('lua_load_build', { build_name: 'escape/private.xml' })).rejects.toThrow('Symlink');
    await expect(call('lua_save_build', { build_name: 'escape/new.xml' })).rejects.toThrow('Symlink');
    await expect(fs.stat(path.join(root, 'new.xml'))).rejects.toThrow();
    await fs.symlink(path.join(root, 'not-created.xml'), path.join(builds, 'dangling.xml'));
    await expect(call('lua_save_build', { build_name: 'dangling.xml' })).rejects.toThrow('Symlinks');
    await expect(call('export_build', { build_name: 'baseline', output_name: 'dangling', output_directory: '.' })).rejects.toThrow('Symlinks');
    await expect(fs.stat(path.join(root, 'not-created.xml'))).rejects.toThrow();
  });

  it('confines export directories and final output filenames before creating them', async () => {
    const { root, builds, call } = await fixture();
    expect(await call('export_build', { build_name: 'baseline', output_name: 'copy' })).toEqual({ build_name: 'baseline.xml', output_name: 'copy.xml', output_directory: 'exports' });
    expect(await call('export_build', { build_name: 'baseline', output_name: 'nested/copy.XML', output_directory: 'variants' })).toMatchObject({ output_name: 'nested/copy.xml', output_directory: 'variants' });
    for (const directory of ['../outside', path.join(root, 'outside')]) await expect(call('export_build', { build_name: 'baseline', output_name: 'copy', output_directory: directory })).rejects.toThrow('relative');
    await expect(call('export_build', { build_name: 'baseline', output_name: '../../outside' })).rejects.toThrow('relative');
    await fs.symlink(root, path.join(builds, 'external'));
    await expect(call('export_build', { build_name: 'baseline', output_name: 'copy', output_directory: 'external' })).rejects.toThrow('Symlink');
    await expect(fs.stat(path.join(root, 'outside'))).rejects.toThrow();
  });

  it('rejects symlinked preset and snapshot storage including descendants generated by the server', async () => {
    const { root, builds, call } = await fixture();
    await fs.symlink(root, path.join(builds, '.pob-mcp-presets'));
    for (const name of ['save_config_preset', 'load_config_preset', 'list_config_presets']) await expect(call(name, { name: 'bossing' })).rejects.toThrow('Symlink');
    await fs.mkdir(path.join(builds, '.pob-mcp/snapshots/baseline.xml'), { recursive: true });
    await fs.symlink(path.join(builds, 'baseline.xml'), path.join(builds, '.pob-mcp/snapshots/baseline.xml/poison.xml'));
    for (const name of ['snapshot_build', 'restore_snapshot', 'list_snapshots', 'save_tree']) await expect(call(name, { build_name: 'baseline', snapshot_id: 'old', nodes: [] })).rejects.toThrow('Symlink');
  });

  it('supports safe presets and snapshots while keeping listings inside the task', async () => {
    const { builds, call } = await fixture();
    expect(await call('save_config_preset', { name: 'bossing' })).toEqual({ name: 'bossing' });
    await fs.mkdir(path.join(builds, '.pob-mcp-presets'));
    await fs.writeFile(path.join(builds, '.pob-mcp-presets/bossing.json'), '{}');
    expect(await call('load_config_preset', { name: 'bossing' })).toEqual({ name: 'bossing' });
    await expect(call('save_config_preset', { name: '../escape' })).rejects.toThrow('relative');
    await expect(call('save_config_preset', { name: 'nested/escape' })).rejects.toThrow('single filename');
    expect(await call('snapshot_build', { build_name: 'baseline', tag: 'before' })).toMatchObject({ build_name: 'baseline.xml' });
    expect(await call('list_snapshots', { build_name: 'deleted-file' })).toMatchObject({ build_name: 'deleted-file.xml' });
    expect(await call('list_builds', {})).toEqual({});
    await fs.symlink(path.join(builds, 'baseline.xml'), path.join(builds, 'alias.xml'));
    for (const tool of ['list_builds', 'start_watching']) await expect(call(tool, {})).rejects.toThrow('Symlinks');
  });

  it('rejects oversized source files before export and preserves supplied arguments', async () => {
    const { builds, call } = await fixture();
    await fs.writeFile(path.join(builds, 'large.xml'), 'x'.repeat(4_000_001));
    await expect(call('export_build', { build_name: 'large', output_name: 'copy' })).rejects.toThrow('4 MB');
    const args = { build_name: 'baseline', output_name: 'copy' };
    await call('export_build', args);
    expect(args).toEqual({ build_name: 'baseline', output_name: 'copy' });
  });

  it('passes confined export arguments through the real file service', async () => {
    const { builds, call } = await fixture();
    const xml='<PathOfBuilding><Build level="90" className="Witch"/><Tree activeSpec="1"><Spec nodes="1"/></Tree><Notes>Baseline</Notes><Items/><Skills/><Config/></PathOfBuilding>';
    await fs.writeFile(path.join(builds,'baseline.xml'),xml);
    const args=await call('export_build',{build_name:'baseline',output_name:'copy',output_directory:'variants'});
    const source=new BuildService(builds),service=new BuildExportService(builds);
    const result=await service.exportBuild(await source.readBuild(String(args.build_name)),{
      outputName:String(args.output_name),outputDirectory:String(args.output_directory),
    },xml);
    expect(result.filePath).toBe(path.join(builds,'variants','copy.xml'));
    expect(await fs.readFile(result.filePath,'utf8')).toContain('Baseline');
    expect(await fs.readFile(path.join(builds,'baseline.xml'),'utf8')).toBe(xml);
  });

  it('checks legacy snapshot folders read by the service', async () => {
    const { root,builds,call }=await fixture();
    await fs.mkdir(path.join(builds,'.pob-mcp/snapshots'),{recursive:true});
    await fs.symlink(root,path.join(builds,'.pob-mcp/snapshots/baseline'));
    await expect(call('restore_snapshot',{build_name:'baseline',snapshot_id:'old'})).rejects.toThrow('Symlinks');
  });
});
