import { describe, it, expect } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import {
  getToolSchemas, getLuaToolSchemas, getOptimizationToolSchemas, getConfigToolSchemas,
  getValidationToolSchemas, getExportToolSchemas, getSkillGemToolSchemas, getTradeToolSchemas,
  getPoeNinjaToolSchemas, getBuildGoalsToolSchemas,
} from '../../src/server/toolSchemas.js';

const ROOT = path.resolve(__dirname, '../..');

const SKIPPED_TOOL_SCAN = new Set(['POB_BRIDGE.md', 'ROADMAP.md']);
const NON_TOOL_NAMES = new Set(['get_tree']);
const TOOL_VERB_PREFIX = /^(analyze|get|lua|list|find|suggest|optimize|search|set|export|compare|validate|create|delete|rename|select|toggle|save|load|import|parse|add|remove|update|connect|calculate|start|stop|classify|generate|restore|snapshot|plan|refresh|watch|allocate|test|batch|modify|setup|move|equip|enable|disable|apply|check|score|explain|diff|query|run|preview|sync|reset)_/;

const registeredTools = () => new Set([
  ...getToolSchemas(),
  ...getLuaToolSchemas(),
  ...getOptimizationToolSchemas(),
  ...getConfigToolSchemas(),
  ...getValidationToolSchemas(),
  ...getExportToolSchemas(),
  ...getSkillGemToolSchemas(),
  ...getTradeToolSchemas(),
  ...getPoeNinjaToolSchemas(),
  ...getBuildGoalsToolSchemas(),
].map((tool) => tool.name));

const docFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return docFiles(full);
    return entry.name.endsWith('.md') ? [full] : [];
  });

const markdownFiles = () => [path.join(ROOT, 'README.md'), ...docFiles(path.join(ROOT, 'docs'))];

describe('docs reference registered tools', () => {
  it('names only registered tools for tool-shaped identifiers', () => {
    const tools = registeredTools();
    const unknown: string[] = [];
    for (const file of markdownFiles()) {
      const name = path.basename(file);
      if (SKIPPED_TOOL_SCAN.has(name)) continue;
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        for (const match of line.matchAll(/\b([a-z]+(?:_[a-z0-9]+)+)\b/g)) {
          const id = match[1];
          if (TOOL_VERB_PREFIX.test(id) && !tools.has(id) && !NON_TOOL_NAMES.has(id)) {
            unknown.push(`${path.relative(ROOT, file)}:${index + 1} ${id}`);
          }
        }
      });
    }
    expect(unknown).toEqual([]);
  });

  it('resolves every relative markdown link and referenced .md file', () => {
    const broken: string[] = [];
    for (const file of markdownFiles()) {
      const text = fs.readFileSync(file, 'utf8');
      const targets = [
        ...text.matchAll(/\]\(([^)\s]+)\)/g),
        ...text.matchAll(/`([\w./-]+\.md)`/g),
      ].map((match) => match[1].split('#')[0]);
      for (const target of targets) {
        if (!target || /^[a-z]+:/i.test(target)) continue;
        if (!fs.existsSync(path.resolve(path.dirname(file), decodeURI(target)))) {
          broken.push(`${path.relative(ROOT, file)} -> ${target}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});

describe('SUGGEST_OPTIMAL_NODES_GUIDE matches suggest_optimal_nodes', () => {
  const guide = fs.readFileSync(path.join(ROOT, 'docs', 'SUGGEST_OPTIMAL_NODES_GUIDE.md'), 'utf8');
  const SUGGEST_GOALS = ['damage', 'dps', 'defense', 'life', 'es', 'resist', 'speed'];

  it('uses only parameters from the tool schema', () => {
    const schema = getOptimizationToolSchemas().find((tool) => tool.name === 'suggest_optimal_nodes');
    expect(schema).toBeDefined();
    const params = new Set(Object.keys(schema?.inputSchema.properties ?? {}));
    const unknown: string[] = [];
    for (const call of guide.matchAll(/suggest_optimal_nodes\(([\s\S]*?)\)/g)) {
      for (const arg of call[1].matchAll(/(\w+)\s*[:=]/g)) {
        if (!params.has(arg[1])) unknown.push(arg[1]);
      }
    }
    expect(unknown).toEqual([]);
  });

  it('uses only goals the handler accepts', () => {
    const goals = [...guide.matchAll(/\bgoal\s*[:=]\s*"([^"]+)"/g)].map((match) => match[1]);
    expect(goals.filter((goal) => !SUGGEST_GOALS.includes(goal))).toEqual([]);
  });
});
