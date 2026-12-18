import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { BuildService } from '../../src/services/buildService.js';
import { BuildExportService } from '../../src/services/buildExportService.js';
import { handleAnalyzeBuild, handleSetBuildNotes } from '../../src/handlers/buildHandlers.js';
import { handleLuaLoadBuild } from '../../src/handlers/luaHandlers.js';

describe('a build name that does not exist', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pob-missing-'));
    await fs.writeFile(path.join(dir, 'Alpha.xml'), '<PathOfBuilding/>');
    await fs.writeFile(path.join(dir, 'Beta.xml'), '<PathOfBuilding/>');
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  const expectNamedMiss = async (promise: Promise<unknown>) => {
    const error = await promise.then(() => null, (e: unknown) => e as Error);
    expect(error).not.toBeNull();
    const message = (error as Error).message;
    expect(message).toMatch(/Build "Ghost" not found/);
    expect(message).toMatch(/Alpha\.xml/);
    expect(message).toMatch(/Beta\.xml/);
    expect(message).toMatch(/list_builds/);
    expect(message).not.toMatch(/ENOENT/);
    expect(message).not.toContain(dir);
  };

  it('BuildService.readBuild names the build and lists the available ones', async () => {
    await expectNamedMiss(new BuildService(dir).readBuild('Ghost'));
  });

  it('BuildService.readBuildXml names the build and lists the available ones', async () => {
    await expectNamedMiss(new BuildService(dir).readBuildXml('Ghost'));
  });

  it('analyze_build names the build and lists the available ones', async () => {
    const context = { buildService: new BuildService(dir), pobDirectory: dir } as unknown as Parameters<typeof handleAnalyzeBuild>[0];
    await expectNamedMiss(handleAnalyzeBuild(context, 'Ghost'));
  });

  it('set_build_notes names the build and lists the available ones', async () => {
    const context = { pobDirectory: dir } as unknown as Parameters<typeof handleSetBuildNotes>[0];
    await expectNamedMiss(handleSetBuildNotes(context, 'Ghost', 'notes'));
  });

  it('lua_load_build names the build and lists the available ones', async () => {
    const luaClient = { getBuildInfo: async () => undefined, loadBuildXml: async () => undefined };
    const context = {
      pobDirectory: dir,
      ensureLuaClient: async () => {},
      getLuaClient: () => luaClient,
    } as unknown as Parameters<typeof handleLuaLoadBuild>[0];
    await expectNamedMiss(handleLuaLoadBuild(context, 'Ghost'));
  });

  it('BuildExportService.saveTree names the build and lists the available ones', async () => {
    const service = new BuildExportService(dir);
    await expectNamedMiss(service.saveTree({ buildName: 'Ghost', nodes: [], masteryEffects: {} } as Parameters<BuildExportService['saveTree']>[0]));
  });

  it('caps the listed names at 20 and says how many were left out', async () => {
    for (let i = 0; i < 25; i++) {
      await fs.writeFile(path.join(dir, `Build${String(i).padStart(2, '0')}.xml`), '<PathOfBuilding/>');
    }

    const message = await new BuildService(dir).readBuild('Ghost').then(() => '', (e: Error) => e.message);
    const listed = message.match(/\.xml/g) ?? [];
    expect(listed).toHaveLength(20);
    expect(message).toMatch(/\+7 more/);
  });
});
