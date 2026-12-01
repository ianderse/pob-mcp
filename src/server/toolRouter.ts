/**
 * Tool Routing Module
 *
 * Routes MCP tool calls to their corresponding handlers with proper context.
 */

import { prepareTaskArguments } from "./taskFilePolicy.js";

import type { OptimizationConstraints } from "../types/optimization.js";
import type { ContextBuilder } from "../utils/contextBuilder.js";
import type { TradeApiClient } from "../services/tradeClient.js";
import type { StatMapper } from "../services/statMapper.js";
import type { ItemRecommendationEngine } from "../services/itemRecommendationEngine.js";
import type { PoeNinjaClient } from "../services/poeNinjaClient.js";

// Import handlers
import { handleListBuilds, handleAnalyzeBuild, handleCompareBuilds, handleGetBuildStats, handleGetBuildNotes, handleSetBuildNotes } from "../handlers/buildHandlers.js";
import { handleStartWatching, handleStopWatching, handleGetRecentChanges, handleWatchStatus, handleRefreshTreeData } from "../handlers/watchHandlers.js";
import { handleCompareTrees, handleGetNearbyNodes, handleFindPath, handleConnectNodes, handleGetPassiveUpgrades, handleSuggestMasteries } from "../handlers/treeHandlers.js";
import { handleGetBuildIssues, formatIssuesResponse } from "../handlers/buildGoalsHandlers.js";
import { handleFindBestAnointment } from "../handlers/anointHandlers.js";
import { handleLuaStart, handleLuaStop, handleLuaNewBuild, handleLuaSaveBuild, handleLuaLoadBuild, handleLuaImportCode, handleLuaImportPobb, handleLuaGetAilments, handleLuaGetTimelessJewels, handleLuaSimulate, handleLuaStatWeights, handleParseItem, handleExportFullStats, handleBatchModify,
  handleLuaGetStats, handleLuaGetBuildSnapshot, handleLuaGetTree, handleLuaSetTree, handleSearchTreeNodes, handleLuaGetBuildInfo, handleLuaReloadBuild, handleUpdateTreeDelta, handleCreateSpec, handleListSpecs, handleSelectSpec, handleDeleteSpec, handleRenameSpec, handleListItemSets, handleSelectItemSet } from "../handlers/luaHandlers.js";
import { handleAddItem, handleGetEquippedItems, handleToggleFlask, handleGetSkillSetup, handleSetMainSkill, handleCreateSocketGroup, handleAddGem, handleSetGemLevel, handleSetGemQuality, handleRemoveSkill, handleRemoveGem, handleSetupSkillWithGems, handleAddMultipleItems, handleSetSocketGroupEnabled, handleSetGemEnabled } from "../handlers/itemSkillHandlers.js";
import { handleAnalyzeDefenses, handleSuggestOptimalNodes, handleOptimizeTree } from "../handlers/optimizationHandlers.js";
import { handleAnalyzeItems, handleOptimizeSkillLinks, handleCreateBudgetBuild } from "../handlers/advancedOptimizationHandlers.js";
import { handleGetConfig, handleSetConfig, handleSetEnemyStats, handleSaveConfigPreset, handleLoadConfigPreset, handleListConfigPresets } from "../handlers/configHandlers.js";
import { handleValidateBuild } from "../handlers/validationHandlers.js";
import { handleExportBuild, handleSaveTree, handleSnapshotBuild, handleListSnapshots, handleRestoreSnapshot, handleExportBuildSummary } from "../handlers/exportHandlers.js";
import { handleAnalyzeSkillLinks, handleSuggestSupportGems, handleCompareGemSetups, handleValidateGemQuality, handleFindOptimalLinks, handleGemUpgradePath } from "../handlers/skillGemHandlers.js";
import { handleSearchTradeItems, handleGetItemPrice, handleGetLeagues, handleSearchStats, handleFindResistanceGear, handleCompareTradeItems, handleFindWeightedTradeItems, handleGenerateWeightedTradeQuery } from "../handlers/tradeHandlers.js";
import { handleGetCurrencyRates, handleFindArbitrage, handleCalculateTradingProfit } from "../handlers/poeNinjaHandlers.js";
import { handleSearchClusterJewels, handleAnalyzeClusterJewels, handleAnalyzeBuildClusterJewels } from "../handlers/clusterJewelHandlers.js";
import { handleGenerateShoppingList } from "../handlers/shoppingListHandlers.js";
import { handlePlanLeveling } from "../handlers/levelingHandlers.js";
import { handleCheckBossReadiness } from "../handlers/bossReadinessHandlers.js";
import { handleSuggestWatchersEye } from "../handlers/jewelAdvisorHandlers.js";
import { handleSuggestCrafting } from "../handlers/craftingAdvisorHandler.js";
import { handleFindItemUpgrades as handleFindItemUpgradesNew } from "../handlers/itemShoppingHandler.js";
import * as toolSchemas from "./toolSchemas.js";
import { handleClassifyItemAffixes, handleListCraftableMods, handleFindAffixTiers } from "../handlers/affixHandlers.js";

export interface ToolRouterDependencies {
  contextBuilder: ContextBuilder;
  tradeClient: TradeApiClient | null;
  statMapper: StatMapper | null;
  recommendationEngine: ItemRecommendationEngine | null;
  ninjaClient: PoeNinjaClient;
  getLuaClient: () => import("../pobLuaBridge.js").PoBLuaApiClient | null;
  ensureLuaClient: () => Promise<void>;
}

type ToolResponse = Promise<{
  content: Array<{
    type: string;
    text: string;
  }>;
}>;

/**
 * Routes a tool call to its handler with appropriate context
 */
/**
 * name -> { required, declared } from every tool-schema source, built once on
 * first use. Used only for pre-dispatch argument validation.
 */
let argSpecByTool: Map<string, { required: string[]; declared: Set<string> }> | null = null;
function getArgSpecByTool() {
  if (!argSpecByTool) {
    argSpecByTool = new Map();
    const all = [
      ...toolSchemas.getToolSchemas(),
      ...toolSchemas.getLuaToolSchemas(),
      ...toolSchemas.getOptimizationToolSchemas(),
      ...toolSchemas.getConfigToolSchemas(),
      ...toolSchemas.getValidationToolSchemas(),
      ...toolSchemas.getExportToolSchemas(),
      ...toolSchemas.getSkillGemToolSchemas(),
      ...toolSchemas.getTradeToolSchemas(),
      ...toolSchemas.getPoeNinjaToolSchemas(),
      ...toolSchemas.getBuildGoalsToolSchemas(),
    ];
    for (const tool of all) {
      const schema = tool?.inputSchema as { required?: string[]; properties?: Record<string, unknown> } | undefined;
      if (!schema) continue;
      argSpecByTool.set(tool.name, {
        required: Array.isArray(schema.required) ? schema.required : [],
        declared: new Set(Object.keys(schema.properties ?? {})),
      });
    }
  }
  return argSpecByTool;
}

export async function routeToolCall(
  name: string,
  args: Record<string, unknown> | undefined,
  deps: ToolRouterDependencies
): ToolResponse {
  // Reject calls missing a declared-required argument BEFORE dispatch. Otherwise the
  // argument arrives as `undefined`, the handler may run anyway, and the tool can
  // report success having done nothing. A misspelled parameter is the usual cause,
  // so undeclared arguments are listed in the error (reported only, never rejected:
  // some handlers legitimately read arguments their schema omits).
  const spec = getArgSpecByTool().get(name);
  if (spec && spec.required.length > 0) {
    const missing = spec.required.filter((key) => args?.[key] === undefined);
    if (missing.length > 0) {
      const extras = Object.keys(args ?? {}).filter((key) => !spec.declared.has(key));
      throw new Error(
        `${name}: missing required argument${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.` +
          (extras.length > 0
            ? ` Also received undeclared argument${extras.length > 1 ? "s" : ""}: ${extras.join(", ")}` +
              ` - likely a name mismatch. Declared: ${[...spec.declared].join(", ")}.`
            : ""),
      );
    }
  }

  // Create handler contexts using contextBuilder
  const handlerContext = deps.contextBuilder.buildHandlerContext();
  if (process.env.POB_RESTRICT_FILES === '1') {
    args = await prepareTaskArguments(name, args ?? {}, handlerContext.pobDirectory);
  }
  const watchContext = deps.contextBuilder.buildWatchContext();
  const treeContext = handlerContext; // tree ops need the same fields as handler context
  const luaContext = deps.contextBuilder.buildLuaContext();
  const itemSkillContext = deps.contextBuilder.buildItemSkillContext();
  const optimizationContext = deps.contextBuilder.buildOptimizationContext();
  const exportContext = deps.contextBuilder.buildExportContext();
  const skillGemContext = deps.contextBuilder.buildSkillGemContext();

  switch (name) {
    case "list_builds":
      return await handleListBuilds(handlerContext);

    case "analyze_build":
      if (!args) throw new Error("Missing arguments");
      return await handleAnalyzeBuild(handlerContext, args.build_name as string);

    case "compare_builds":
      if (!args) throw new Error("Missing arguments");
      return await handleCompareBuilds(
        handlerContext,
        args.build1 as string,
        args.build2 as string
      );

    case "get_build_stats":
      if (!args) throw new Error("Missing arguments");
      return await handleGetBuildStats(handlerContext, args.build_name as string);

    case "start_watching":
      return handleStartWatching(watchContext);

    case "stop_watching":
      return await handleStopWatching(watchContext);

    case "get_recent_changes":
      return handleGetRecentChanges(watchContext, args?.limit as number | undefined);

    case "watch_status":
      return handleWatchStatus(watchContext);

    case "refresh_tree_data":
      return await handleRefreshTreeData(watchContext, args?.version as string | undefined);

    // Phase 3 tools
    case "compare_trees":
      if (!args) throw new Error("Missing arguments");
      return await handleCompareTrees(
        treeContext,
        args.build1 as string,
        args.build2 as string
      );

    case "get_nearby_nodes":
      return await handleGetNearbyNodes(
        treeContext,
        args?.build_name as string | undefined,
        args?.max_distance as number | undefined,
        args?.filter as string | undefined
      );

    case "find_path_to_node":
      if (!args) throw new Error("Missing arguments");
      return await handleFindPath(
        treeContext,
        args.build_name as string,
        args.target_node_id as string,
        args.from_node_id as string | undefined
      );

    case "connect_nodes":
      if (!args) throw new Error("Missing arguments");
      return await handleConnectNodes(
        treeContext,
        args.build_name as string | undefined,
        args.target_node_ids as string[],
        args.validate as boolean | undefined
      );

    // Lua bridge tools
    case "lua_start":
      return await handleLuaStart(luaContext);

    case "lua_get_capabilities": {
      await deps.ensureLuaClient();
      const client = deps.getLuaClient();
      if (!client) throw new Error("Lua bridge not active. Use lua_start first.");
      const capabilities = await client.getCapabilities();
      const actions = Array.isArray(capabilities.actions) ? capabilities.actions.join(', ') : 'Not reported by this bridge';
      return { content: [{ type: "text" as const, text: `=== PoB Bridge Capabilities ===\n\nMode: ${capabilities.mode ?? 'unreported'}\nAdapter: ${capabilities.adapter ?? 'unknown'}\nActions: ${actions}` }] };
    }

    case "lua_stop":
      return await handleLuaStop(luaContext);

    case "lua_new_build":
      return await handleLuaNewBuild(luaContext, args?.class_name as string | undefined, args?.ascendancy as string | undefined);

    case "lua_save_build":
      if (!args) throw new Error("Missing arguments");
      return await handleLuaSaveBuild(luaContext, args.build_name as string, args.overwrite === true);

    case "lua_load_build":
      if (!args) throw new Error("Missing arguments");
      return await handleLuaLoadBuild(
        luaContext,
        args.build_name as string | undefined,
        args.build_xml as string | undefined,
        args.name as string | undefined
      );

    case "lua_import_code":
      if (!args) throw new Error("Missing arguments");
      return await handleLuaImportCode(
        luaContext,
        args.code as string,
        args.name as string | undefined
      );

    case "lua_import_pobb":
      if (!args?.url_or_id) throw new Error("Missing url_or_id");
      return await handleLuaImportPobb(
        luaContext,
        args.url_or_id as string,
        args.name as string | undefined
      );

    case "set_character_level": {
      if (!args) throw new Error("Missing arguments");
      const level = args.level as number;
      if (!level || level < 1 || level > 100) throw new Error("level must be between 1 and 100");
      await deps.ensureLuaClient();
      const luaClient = deps.getLuaClient();
      if (!luaClient) throw new Error("Lua bridge not active. Use lua_start first.");
      await luaClient.setLevel(level);
      const stats = await luaClient.getStats(['Life', 'EnergyShield', 'Mana', 'ManaUnreserved']);
      return {
        content: [{
          type: "text" as const,
          text: `✅ Character level set to ${level}.\n\nUpdated stats:\n  Life: ${stats.Life ?? '-'}  |  ES: ${stats.EnergyShield ?? '-'}  |  Mana: ${stats.Mana ?? '-'}  |  Mana Unreserved: ${stats.ManaUnreserved ?? '-'}`,
        }],
      };
    }

    case "lua_get_ailments":
      return await handleLuaGetAilments(luaContext);

    case "lua_get_timeless_jewels":
      return await handleLuaGetTimelessJewels(luaContext, args?.include_unallocated === true);

    case "lua_simulate":
      return await handleLuaSimulate(luaContext, {
        addNodes: args?.addNodes as number[] | undefined,
        removeNodes: args?.removeNodes as number[] | undefined,
        masteryEffects: args?.masteryEffects as Record<string, number> | undefined,
        itemText: args?.itemText as string | undefined,
        slotName: args?.slotName as string | undefined,
        toggleFlask: args?.toggleFlask as number | undefined,
        useFullDPS: args?.useFullDPS as boolean | undefined,
      });

    case "export_full_stats":
      return await handleExportFullStats(luaContext, args?.filter as string | undefined);

    case "parse_item":
      return await handleParseItem(luaContext, args?.text as string | undefined);

    case "batch_modify":
      return await handleBatchModify(luaContext, args?.changes as Parameters<typeof handleBatchModify>[1]);

    case "lua_stat_weights":
      return await handleLuaStatWeights(luaContext, {
        focus: args?.focus as 'dps' | 'defence' | 'both' | undefined,
        slot: args?.slot as string | undefined,
      });

    case "lua_get_stats":
      return await handleLuaGetStats(luaContext, args?.category as string | undefined);

    case "lua_get_build_snapshot":
      return await handleLuaGetBuildSnapshot(luaContext);

    case "lua_get_tree":
      return await handleLuaGetTree(luaContext, args?.include_node_ids as boolean | undefined);

    case "lua_get_build_info":
      return await handleLuaGetBuildInfo(luaContext);

    case "lua_reload_build":
      return await handleLuaReloadBuild(luaContext, args?.build_name as string | undefined);

    case "update_tree_delta":
      if (!args) throw new Error("Missing arguments");
      return await handleUpdateTreeDelta(
        luaContext,
        args.add_nodes as string[] | undefined,
        args.remove_nodes as string[] | undefined,
        args.mastery_effects as Record<string, number> | undefined
      );

    case "create_spec":
      return await handleCreateSpec(
        luaContext,
        args?.title as string | undefined,
        args?.copyFrom as number | undefined,
        args?.activate as boolean | undefined
      );

    case "list_specs":
      return await handleListSpecs(luaContext);

    case "select_spec":
      if (args?.index == null) throw new Error("Missing index");
      return await handleSelectSpec(luaContext, args.index as number);

    case "delete_spec":
      if (args?.index == null) throw new Error("Missing index");
      return await handleDeleteSpec(luaContext, args.index as number);

    case "rename_spec":
      if (!args?.index || !args?.title) throw new Error("Missing index or title");
      return await handleRenameSpec(luaContext, args.index as number, args.title as string);

    case "list_item_sets":
      return await handleListItemSets(luaContext);

    case "select_item_set":
      if (args?.id == null) throw new Error("Missing id");
      return await handleSelectItemSet(luaContext, args.id as number);

    // Phase 9: Configuration Tools
    case "get_config":
      const getConfigContext = {
        getLuaClient: deps.getLuaClient,
        ensureLuaClient: deps.ensureLuaClient,
      };
      return await handleGetConfig(getConfigContext);

    case "set_config":
      if (!args) throw new Error("Missing arguments");
      const setConfigContext = {
        getLuaClient: deps.getLuaClient,
        ensureLuaClient: deps.ensureLuaClient,
      };
      return await handleSetConfig(setConfigContext, {
        config_name: args.config_name as string,
        value: args.value as boolean | number | string,
      });

    case "set_enemy_stats":
      const setEnemyContext = {
        getLuaClient: deps.getLuaClient,
        ensureLuaClient: deps.ensureLuaClient,
      };
      return await handleSetEnemyStats(setEnemyContext, {
        level: args?.level as number | undefined,
        fire_resist: args?.fire_resist as number | undefined,
        cold_resist: args?.cold_resist as number | undefined,
        lightning_resist: args?.lightning_resist as number | undefined,
        chaos_resist: args?.chaos_resist as number | undefined,
        armor: args?.armor as number | undefined,
        evasion: args?.evasion as number | undefined,
      });

    case "save_config_preset":
      if (!args?.name) throw new Error("Missing preset name");
      return await handleSaveConfigPreset(deps.contextBuilder.buildConfigPresetContext(), args.name as string);

    case "load_config_preset":
      if (!args?.name) throw new Error("Missing preset name");
      return await handleLoadConfigPreset(deps.contextBuilder.buildConfigPresetContext(), args.name as string);

    case "list_config_presets":
      return await handleListConfigPresets(deps.contextBuilder.buildConfigPresetContext());

    case "lua_set_tree":
      if (!args) throw new Error("Missing arguments");
      return await handleLuaSetTree(luaContext, args);

    case "search_tree_nodes": {
      if (!args) throw new Error("Missing arguments");
      // Support both 'query' (schema name) and 'keyword' (legacy name)
      const searchQuery = (args.query ?? args.keyword ?? args.q) as string | undefined;
      if (!searchQuery || String(searchQuery).trim().length === 0) {
        throw new Error(`search_tree_nodes requires a 'query' parameter (received args: ${JSON.stringify(Object.keys(args))})`);
      }
      return await handleSearchTreeNodes(
        luaContext,
        String(searchQuery).trim(),
        args.node_type as string | undefined,
        (args.limit || args.max_results) as number | undefined,
        args.include_allocated as boolean | undefined
      );
    }

    // Phase 4: Item & Skill tools
    case "add_item":
      if (!args) throw new Error("Missing arguments");
      return await handleAddItem(itemSkillContext, args.item_text as string, args.slot_name as string | undefined, args.no_auto_equip as boolean | undefined);

    case "get_equipped_items":
      return await handleGetEquippedItems(itemSkillContext);

    case "toggle_flask":
      if (!args) throw new Error("Missing arguments");
      return await handleToggleFlask(itemSkillContext, args.flask_number as number, args.active as boolean);

    case "get_skill_setup":
      return await handleGetSkillSetup(itemSkillContext, args?.main_only !== false);

    case "set_main_skill":
      if (!args) throw new Error("Missing arguments");
      return await handleSetMainSkill(itemSkillContext, args.group_index as number, (args.active_skill_index ?? args.gem_index) as number | undefined, args.skill_part as number | undefined);

    case "create_socket_group":
      return await handleCreateSocketGroup(itemSkillContext, args?.label as string | undefined, args?.slot as string | undefined, args?.enabled as boolean | undefined, args?.include_in_full_dps as boolean | undefined);

    case "add_gem":
      if (!args) throw new Error("Missing arguments");
      return await handleAddGem(itemSkillContext, args.group_index as number, args.gem_name as string, args.level as number | undefined, args.quality as number | undefined, (args.quality_type ?? args.quality_id) as string | undefined, args.enabled as boolean | undefined);

    case "set_gem_level":
      if (!args) throw new Error("Missing arguments");
      return await handleSetGemLevel(itemSkillContext, args.group_index as number, args.gem_index as number, args.level as number);

    case "set_gem_quality":
      if (!args) throw new Error("Missing arguments");
      return await handleSetGemQuality(itemSkillContext, args.group_index as number, args.gem_index as number, args.quality as number, (args.quality_type ?? args.quality_id) as string | undefined);

    case "remove_skill":
      if (!args) throw new Error("Missing arguments");
      return await handleRemoveSkill(itemSkillContext, args.group_index as number);

    case "remove_gem":
      if (!args) throw new Error("Missing arguments");
      return await handleRemoveGem(itemSkillContext, args.group_index as number, args.gem_index as number);

    case "toggle_socket_group":
      if (!args) throw new Error("Missing arguments");
      return await handleSetSocketGroupEnabled(itemSkillContext, args.group_index as number, args.enabled as boolean);

    case "toggle_gem":
      if (!args) throw new Error("Missing arguments");
      return await handleSetGemEnabled(itemSkillContext, args.group_index as number, args.gem_index as number, args.enabled as boolean);

    case "setup_skill_with_gems": {
      if (!args) throw new Error("Missing arguments");
      // Schema exposes active_gem (string) + support_gems (string[]), build the gems array here
      const activeGemName = args.active_gem as string | undefined;
      const supportGemNames = args.support_gems as string[] | undefined;
      if (!activeGemName) throw new Error("active_gem is required");
      const gemsArray: Array<{name: string}> = [
        { name: activeGemName },
        ...(supportGemNames || []).map((n: string) => ({ name: n })),
      ];
      return await handleSetupSkillWithGems(
        itemSkillContext,
        gemsArray,
        args.label as string | undefined,
        args.slot as string | undefined,
        args.enabled as boolean | undefined,
        args.include_in_full_dps as boolean | undefined
      );
    }

    case "add_multiple_items":
      if (!args) throw new Error("Missing arguments");
      return await handleAddMultipleItems(
        itemSkillContext,
        args.items as Array<{item_text: string; slot_name?: string}>
      );

    // Phase 6: Build Optimization tools
    case "analyze_defenses":
      return await handleAnalyzeDefenses(
        optimizationContext,
        args?.build_name as string | undefined,
        args?.sweep_resistances === true
      );

    case "suggest_optimal_nodes":
      if (!args) throw new Error("Missing arguments");
      return await handleSuggestOptimalNodes(
        optimizationContext,
        args.build_name as string,
        args.goal as string,
        (args.points_available || args.max_points) as number | undefined
      );

    case "optimize_tree":
      if (!args) throw new Error("Missing arguments");
      return await handleOptimizeTree(
        optimizationContext,
        args.build_name as string,
        args.goal as string,
        args.max_points as number | undefined,
        args.constraints as OptimizationConstraints | undefined
      );

    case "analyze_items":
      const advancedOptContext = deps.contextBuilder.buildAdvancedOptimizationContext();
      return await handleAnalyzeItems(
        advancedOptContext,
        args?.build_name as string | undefined
      );

    case "optimize_skill_links":
      const skillLinkContext = deps.contextBuilder.buildAdvancedOptimizationContext();
      return await handleOptimizeSkillLinks(
        skillLinkContext,
        args?.build_name as string | undefined
      );

    case "create_budget_build":
      if (!args) throw new Error("Missing arguments");
      const budgetBuildContext = deps.contextBuilder.buildAdvancedOptimizationContext();
      return await handleCreateBudgetBuild(
        budgetBuildContext,
        args.build_name as string,
        (args.budget_tier || 'league-start') as string
      );

    // Phase 7: Build Validation
    case "validate_build":
      const validationContext = deps.contextBuilder.buildValidationContext();
      return await handleValidateBuild(validationContext, {
        build_name: args?.build_name as string | undefined,
      });

    // Phase 8: Export and Persistence Tools
    case "export_build":
      if (!args) throw new Error("Missing arguments");
      return await handleExportBuild(exportContext, {
        build_name: args.build_name as string,
        output_name: args.output_name as string,
        output_directory: args.output_directory as string | undefined,
        overwrite: args.overwrite as boolean | undefined,
        notes: args.notes as string | undefined,
      });

    case "save_tree":
      if (!args) throw new Error("Missing arguments");
      return await handleSaveTree(exportContext, {
        build_name: args.build_name as string,
        nodes: args.nodes as string[],
        mastery_effects: args.mastery_effects as Record<string, number> | undefined,
        backup: args.backup as boolean | undefined,
      });

    case "snapshot_build":
      if (!args) throw new Error("Missing arguments");
      return await handleSnapshotBuild(exportContext, {
        build_name: args.build_name as string,
        description: args.description as string | undefined,
        tag: args.tag as string | undefined,
      });

    case "list_snapshots":
      if (!args) throw new Error("Missing arguments");
      return await handleListSnapshots(exportContext, {
        build_name: args.build_name as string,
        limit: args.limit as number | undefined,
        tag_filter: args.tag_filter as string | undefined,
      });

    case "restore_snapshot":
      if (!args) throw new Error("Missing arguments");
      return await handleRestoreSnapshot(exportContext, {
        build_name: args.build_name as string,
        snapshot_id: args.snapshot_id as string,
        backup_current: args.backup_current as boolean | undefined,
      });

    case "export_build_summary":
      return await handleExportBuildSummary(deps.contextBuilder.buildExportContext());

    // Skill Gem Analysis Tools (Phase 11)
    case "analyze_skill_links":
      return await handleAnalyzeSkillLinks(skillGemContext, args);

    case "suggest_support_gems":
      return await handleSuggestSupportGems(skillGemContext, args);

    case "compare_gem_setups":
      if (!args) throw new Error("Missing arguments");
      return await handleCompareGemSetups(skillGemContext, {
        build_name: args.build_name as string,
        skill_index: args.skill_index as number | undefined,
        setups: args.setups as Array<{ name: string; gems: string[] }>,
      });

    case "validate_gem_quality":
      return await handleValidateGemQuality(skillGemContext, args);

    case "find_optimal_links":
      if (!args) throw new Error("Missing arguments");
      return await handleFindOptimalLinks(skillGemContext, {
        build_name: args.build_name as string,
        skill_index: args.skill_index as number | undefined,
        link_count: args.link_count as number,
        budget: args.budget as "league_start" | "mid_league" | "endgame" | undefined,
      });

    // ========================================
    // Trade API Tools
    // ========================================
    case "search_trade_items": {
      if (!deps.tradeClient) {
        throw new Error("Trade API is not enabled. Set POE_TRADE_ENABLED=true to enable.");
      }
      if (!args || !args.league) {
        throw new Error("Missing required argument: league");
      }
      const tradeContext = {
        tradeClient: deps.tradeClient,
        statMapper: deps.statMapper || undefined,
        ninjaClient: deps.ninjaClient
      };
      return await handleSearchTradeItems(tradeContext, args as Parameters<typeof handleSearchTradeItems>[1]);
    }

    case "find_weighted_trade_items":
      if (!deps.tradeClient) throw new Error('Trade API is not enabled. Set POE_TRADE_ENABLED=true to enable.');
      if (!args?.league || !args?.slot) throw new Error('find_weighted_trade_items requires league and slot');
      return await handleFindWeightedTradeItems({ tradeClient: deps.tradeClient, statMapper: deps.statMapper || undefined, ninjaClient: deps.ninjaClient, getLuaClient: deps.getLuaClient, ensureLuaClient: deps.ensureLuaClient }, args as Parameters<typeof handleFindWeightedTradeItems>[1]);

    case "get_item_price": {
      if (!deps.tradeClient) {
        throw new Error("Trade API is not enabled. Set POE_TRADE_ENABLED=true to enable.");
      }
      const tradeContext = {
        tradeClient: deps.tradeClient,
        statMapper: deps.statMapper || undefined,
        ninjaClient: deps.ninjaClient
      };
      if (!args) throw new Error("Missing arguments");
      return await handleGetItemPrice(tradeContext, {
        item_name: args.item_name as string,
        league: args.league as string | undefined,
        item_type: args.item_type as string | undefined,
        rarity: args.rarity as "unique" | "rare" | "magic" | "normal" | undefined,
      });
    }

    case "get_leagues": {
      if (!deps.tradeClient) {
        throw new Error("Trade API is not enabled. Set POE_TRADE_ENABLED=true to enable.");
      }
      const tradeContext = {
        tradeClient: deps.tradeClient,
        statMapper: deps.statMapper || undefined,
        ninjaClient: deps.ninjaClient
      };
      return await handleGetLeagues(tradeContext);
    }

    case "search_stats": {
      if (!deps.tradeClient || !deps.statMapper) {
        throw new Error("Trade API is not enabled. Set POE_TRADE_ENABLED=true to enable.");
      }
      if (!args) throw new Error("Missing arguments");
      const tradeContext = {
        tradeClient: deps.tradeClient,
        statMapper: deps.statMapper,
        ninjaClient: deps.ninjaClient
      };
      return await handleSearchStats(tradeContext, {
        query: args.query as string,
        limit: args.limit as number | undefined,
      });
    }

    case "find_item_upgrades": {
      if (!args) throw new Error("Missing arguments");
      return await handleFindItemUpgradesNew(
        { getLuaClient: deps.getLuaClient },
        args as Parameters<typeof handleFindItemUpgradesNew>[1]
      );
    }

    case "find_resistance_gear": {
      if (!deps.tradeClient || !deps.recommendationEngine) {
        throw new Error("Trade API is not enabled. Set POE_TRADE_ENABLED=true to enable.");
      }
      if (!args) throw new Error("Missing arguments");
      const tradeContext = {
        tradeClient: deps.tradeClient,
        statMapper: deps.statMapper || undefined,
        recommendationEngine: deps.recommendationEngine,
        ninjaClient: deps.ninjaClient
      };
      return await handleFindResistanceGear(tradeContext, args as Parameters<typeof handleFindResistanceGear>[1]);
    }

    case "compare_trade_items": {
      if (!deps.tradeClient) {
        throw new Error("Trade API is not enabled. Set POE_TRADE_ENABLED=true to enable.");
      }
      if (!args) throw new Error("Missing arguments");
      const tradeContext = {
        tradeClient: deps.tradeClient,
        statMapper: deps.statMapper || undefined,
        recommendationEngine: deps.recommendationEngine || undefined,
        ninjaClient: deps.ninjaClient
      };
      return await handleCompareTradeItems(tradeContext, args as Parameters<typeof handleCompareTradeItems>[1]);
    }

    case "search_cluster_jewels": {
      if (!deps.tradeClient) {
        throw new Error("Trade API is not enabled. Set POE_TRADE_ENABLED=true to enable.");
      }
      if (!args) throw new Error("Missing arguments");
      const tradeContext = {
        tradeClient: deps.tradeClient,
        statMapper: deps.statMapper || undefined,
        ninjaClient: deps.ninjaClient
      };
      return await handleSearchClusterJewels(tradeContext, args as Parameters<typeof handleSearchClusterJewels>[1]);
    }

    case "analyze_cluster_jewels": {
      if (!args) throw new Error("Missing arguments");
      const buildContext = {
        buildService: deps.contextBuilder.buildHandlerContext().buildService
      };
      return await handleAnalyzeClusterJewels(buildContext, {
        build_name: args.build_name as string
      });
    }

    case "generate_shopping_list": {
      if (!deps.tradeClient) {
        throw new Error("Trade API is not enabled. Set POE_TRADE_ENABLED=true to enable.");
      }
      if (!args) throw new Error("Missing arguments");
      const shoppingContext = {
        buildService: deps.contextBuilder.buildHandlerContext().buildService,
        tradeClient: deps.tradeClient,
        statMapper: deps.statMapper || undefined,
        ninjaClient: deps.ninjaClient
      };
      return await handleGenerateShoppingList(shoppingContext, {
        build_name: args.build_name as string,
        league: args.league as string,
        budget: args.budget_tier as 'budget' | 'medium' | 'endgame' | undefined
      });
    }

    // ========================================
    // poe.ninja API Tools
    // ========================================
    case "get_currency_rates": {
      if (!args) throw new Error("Missing arguments");
      const ninjaContext = {
        ninjaClient: deps.ninjaClient
      };
      return await handleGetCurrencyRates(ninjaContext, args as Parameters<typeof handleGetCurrencyRates>[1]);
    }

    case "find_arbitrage": {
      if (!args) throw new Error("Missing arguments");
      const ninjaContext = {
        ninjaClient: deps.ninjaClient
      };
      return await handleFindArbitrage(ninjaContext, args as Parameters<typeof handleFindArbitrage>[1]);
    }

    case "calculate_trading_profit": {
      if (!args) throw new Error("Missing arguments");
      const ninjaContext = {
        ninjaClient: deps.ninjaClient
      };
      return await handleCalculateTradingProfit(ninjaContext, args as Parameters<typeof handleCalculateTradingProfit>[1]);
    }

    // Build Goals Tools
    case "get_build_issues": {
      const goalsContext = {
        getLuaClient: deps.getLuaClient,
        ensureLuaClient: deps.ensureLuaClient,
      };
      const { issues, stats } = await handleGetBuildIssues(goalsContext);
      return formatIssuesResponse(issues, stats);
    }

    case "get_passive_upgrades": {
      const upgradesContext = {
        getLuaClient: deps.getLuaClient,
        ensureLuaClient: deps.ensureLuaClient,
      };
      const focus = (args?.focus as 'dps' | 'defence' | 'both') || 'both';
      const maxResults = (args?.max_results as number) || 10;
      return await handleGetPassiveUpgrades(upgradesContext, focus, maxResults);
    }

    case "analyze_build_cluster_jewels":
      return await handleAnalyzeBuildClusterJewels({
        getLuaClient: deps.getLuaClient,
        ensureLuaClient: deps.ensureLuaClient,
      });

    case "suggest_watchers_eye":
      return await handleSuggestWatchersEye({
        getLuaClient: deps.getLuaClient,
        ensureLuaClient: deps.ensureLuaClient,
      });

    case "check_boss_readiness":
      if (!args?.boss) throw new Error("Missing boss name");
      return await handleCheckBossReadiness(
        { getLuaClient: deps.getLuaClient, ensureLuaClient: deps.ensureLuaClient },
        args.boss as string
      );

    case "plan_leveling":
      return await handlePlanLeveling(
        {
          getLuaClient: deps.getLuaClient,
          ensureLuaClient: deps.ensureLuaClient,
          readBuild: (name: string) =>
            deps.contextBuilder.buildHandlerContext().buildService.readBuild(name),
        },
        args || {}
      );

    case "suggest_masteries":
      return await handleSuggestMasteries({
        getLuaClient: deps.getLuaClient,
        ensureLuaClient: deps.ensureLuaClient,
      });

    case "find_best_anointment":
      if (!args?.slot || typeof args.slot !== 'string') throw new Error('find_best_anointment requires a slot');
      return await handleFindBestAnointment({ getLuaClient: deps.getLuaClient, ensureLuaClient: deps.ensureLuaClient }, { slot: args.slot, focus: args.focus as 'dps' | 'defence' | 'both' | undefined, max_results: args.max_results as number | undefined });

    case "generate_weighted_trade_query":
      if (!args?.slot || typeof args.slot !== 'string') throw new Error('generate_weighted_trade_query requires a slot');
      return await handleGenerateWeightedTradeQuery({ getLuaClient: deps.getLuaClient, ensureLuaClient: deps.ensureLuaClient }, { slot: args.slot, league: args.league as string | undefined, options: args.options as Record<string, unknown> | undefined });

    case "get_build_notes":
      if (!args?.build_name) throw new Error("Missing build_name");
      return await handleGetBuildNotes(deps.contextBuilder.buildHandlerContext(), args.build_name as string);

    case "set_build_notes":
      if (!args?.build_name) throw new Error("Missing build_name");
      if (args?.notes == null) throw new Error("Missing notes");
      return await handleSetBuildNotes(deps.contextBuilder.buildHandlerContext(), args.build_name as string, args.notes as string);

    case "gem_upgrade_path":
      return await handleGemUpgradePath(
        deps.contextBuilder.buildSkillGemContext(),
        args || {}
      );

    case "suggest_crafting": {
      const craftingContext = {
        getLuaClient: deps.getLuaClient,
        ninjaClient: deps.ninjaClient,
      };
      return await handleSuggestCrafting(craftingContext, args as Parameters<typeof handleSuggestCrafting>[1]);
    }

    case "classify_item_affixes":
      return await handleClassifyItemAffixes({ mod_lines: (args?.mod_lines as string[]) ?? [] });

    case "list_craftable_mods":
      return await handleListCraftableMods({
        item_class: String(args?.item_class ?? ""),
        item_level: Number(args?.item_level ?? 0),
        affix_type: args?.affix_type === undefined ? undefined : String(args.affix_type),
        search: args?.search === undefined ? undefined : String(args.search),
      });

    case "find_affix_tiers":
      return await handleFindAffixTiers({
        search: String(args?.search ?? ""),
        affix_type: args?.affix_type === undefined ? undefined : String(args.affix_type),
        slot_tags: (args?.slot_tags as string[]) ?? undefined,
        max_item_level: args?.max_item_level === undefined ? undefined : Number(args.max_item_level),
        include_unobtainable: Boolean(args?.include_unobtainable),
        max_results: args?.max_results === undefined ? undefined : Number(args.max_results),
      });

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
