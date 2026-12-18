import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { handleListCraftableMods } from '../../src/handlers/affixHandlers.js';
import { routeToolCall } from '../../src/server/toolRouter.js';
import * as store from '../../src/services/modDataStore.js';
import type { ModEntry } from '../../src/services/modDataStore.js';
import { textOf } from '../helpers/response.js';

const craft = (index: number, type: ModEntry['type']): ModEntry => ({
  id: `master:${type}${index}`,
  source: 'master',
  type,
  affix: `${type} ${index}`,
  statLines: [`+${index} to stat ${type} ${index}`],
  level: 1,
  group: `${type}Group${index}`,
  modTags: [],
  slotTags: [],
  allSlotTags: [],
  itemClasses: ['Body Armour'],
  obtainable: true,
});

const manyCrafts: ModEntry[] = [
  ...Array.from({ length: 30 }, (_, i) => craft(i, 'Prefix')),
  ...Array.from({ length: 30 }, (_, i) => craft(i, 'Suffix')),
];

const entryLines = (text: string): string[] => text.split('\n').filter((line) => /^ {2}\[/.test(line));

beforeEach(() => {
  jest.spyOn(store, 'loadMasterMods').mockReturnValue(manyCrafts);
});

afterEach(() => { jest.restoreAllMocks(); });

describe('list_craftable_mods output bound', () => {
  it('lists at most 25 entries by default and says how many were left out', async () => {
    const text = textOf(await handleListCraftableMods({ item_class: 'Body Armour', item_level: 84 }));

    expect(text).toContain('Available (60):');
    expect(entryLines(text)).toHaveLength(25);
    expect(text).toContain('35 more; narrow with search or affix_type, or raise limit');
  });

  it.each([Number.NaN, 0, -3])('falls back to the default for limit %p', async (limit) => {
    const text = textOf(await handleListCraftableMods({ item_class: 'Body Armour', item_level: 84, limit }));

    expect(entryLines(text)).toHaveLength(25);
    expect(text).toContain('35 more');
  });

  it('passes limit through the tool router', async () => {
    const stub = {} as never;
    const deps = {
      contextBuilder: {
        buildHandlerContext: () => stub, buildWatchContext: () => stub, buildLuaContext: () => stub,
        buildItemSkillContext: () => stub, buildOptimizationContext: () => stub, buildExportContext: () => stub,
        buildSkillGemContext: () => stub, buildValidationContext: () => stub,
      },
      tradeClient: {}, statMapper: null, recommendationEngine: null, ninjaClient: {},
      getLuaClient: () => null, ensureLuaClient: async () => {},
    } as never;

    const text = textOf(await routeToolCall('list_craftable_mods', { item_class: 'Body Armour', item_level: 84, limit: 5 }, deps));

    expect(entryLines(text)).toHaveLength(5);
    expect(text).toContain('55 more; narrow with search or affix_type, or raise limit');
  });

  it('treats affix_type case-insensitively', async () => {
    const proper = textOf(await handleListCraftableMods({ item_class: 'Body Armour', item_level: 84, affix_type: 'Prefix' }));
    const lower = textOf(await handleListCraftableMods({ item_class: 'Body Armour', item_level: 84, affix_type: 'prefix' }));

    expect(lower).toBe(proper);
    expect(entryLines(lower).every((line) => line.includes('[Prefix]'))).toBe(true);
  });
});
