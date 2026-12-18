# Quick Start Guide: suggest_optimal_nodes

## What It Does

Intelligently analyzes your build and recommends the **best passive tree nodes** to allocate based on your goal. Uses actual PoB calculations to rank nodes by efficiency (stat gain per point spent).

## Basic Usage

```
suggest_optimal_nodes(
  build_name: "MyBuild.xml",
  goal: "life"
)
```

**Result:** Top 10 life nodes ranked by efficiency, with paths and stat projections.

## Supported Goals

- `damage` - Damage, weighted towards your build's archetype
- `dps` - DPS, weighted towards your build's archetype
- `defense` - Life, armour, evasion, block and energy shield
- `life` - Maximum life
- `es` - Maximum energy shield
- `resist` - Elemental resistances
- `speed` - Attack, cast and movement speed

Any other value is used as a literal search keyword, so use one of the goals above.

## Natural Language Support

You can also use natural language:
- "increase life" → `life`
- "more damage" → `damage`
- "get tankier" → `defense`
- "cap my resistances" → `resist`

## Parameters

```
suggest_optimal_nodes(
  build_name: "MyBuild.xml",
  goal: "damage",
  points_available: 15
)
```

- `build_name` (required): build file to load
- `goal` (required): one of the goals above
- `points_available` (optional): passive points to spend (default: 10)

## Example Workflows

### 1. Simple DPS Boost
```
User: "Suggest nodes to increase my DPS"

suggest_optimal_nodes(build_name="Deadeye.xml", goal="damage")

→ Returns: Top DPS nodes
→ Pick: #1 recommendation
```

### 2. Defensive Improvements
```
User: "I'm too squishy, need more life"

suggest_optimal_nodes(build_name="GlassCannon.xml", goal="life", points_available=15)

→ Returns: Life nodes
→ Current: 3,200 life
→ Projected: 5,100 life (+59% with top 3)
```

### 3. Resistance Fixing
```
User: "Need to cap my resistances"

suggest_optimal_nodes(build_name="MyBuild.xml", goal="resist")

→ Targets lowest resistance
→ Shows resistance nodes ranked by efficiency
```

## Understanding the Output

### Top Recommendation Example
```
1. ⭐ Constitution [26725] (NOTABLE) - EFFICIENCY: +180 life/point
   Path: 4 nodes to allocate
   Stat Gain: +720 (+17.1% increase)
   Bonus: +30 STR
```

**Breakdown:**
- `⭐` = Top pick (best efficiency)
- `Constitution` = Node name
- `[26725]` = Node ID
- `(NOTABLE)` = Node type (keystone/notable/small)
- `+180 life/point` = **Efficiency score** (key metric!)
- `Path: 4 nodes` = Total passive points needed
- `Stat Gain: +720` = Total life increase
- `+17.1% increase` = Percentage improvement
- `Bonus: +30 STR` = Secondary benefits

### Summary Section
```
**SUMMARY:**
Best Pick: Constitution (+180 life/point)
Top 3 picks would give +1,720 life for 12 points (143 life/point average)
Current: 4,200 → Projected: 5,920 (+41% increase)
```

**Shows:**
- Single best node
- Combined value of top 3
- Total point cost
- Projected new stat value

### Tip
```
**TIP:** Allocate the top pick first, then re-run this tool to find the next best options.
```

**Why?** After allocating nodes, the tree changes. Re-running finds the new best options based on updated tree.

## Iterative Optimization

**Best Practice:**
1. Run `suggest_optimal_nodes`
2. Pick top recommendation
3. Test it with `lua_simulate`, then apply it with `update_tree_delta`
4. If good, keep it
5. Re-run `suggest_optimal_nodes` to find next best
6. Repeat until satisfied

This ensures each allocation is optimal given the current tree.

## Common Questions

### Q: How does it rank nodes?
**A:** By **efficiency** (stat gain per point spent). A node giving +720 life for 4 points (180/point) ranks higher than +100 life for 1 point (100/point).

### Q: Are these actual PoB calculations?
**A:** Yes! The tool loads your build into PoB's Lua engine, allocates each path, and measures real stat changes.

### Q: Why do some nodes show "Bonus" stats?
**A:** Secondary benefits. E.g., a life node might also give +30 STR, which improves melee damage if you scale with STR.

### Q: What if I get "No unallocated nodes found"?
**A:** Try:
- Choosing a different goal
- Checking for unallocated nodes near your tree with `get_nearby_nodes`

### Q: Are keystones included?
**A:** Yes! Keystones are searched alongside notables and are marked `[KEYSTONE]`.

### Q: How long does it take?
**A:** Typically 20-30 seconds for ~20 candidates. Each candidate requires pathfinding + Lua stat calculation (~1s each).

### Q: Does it consider travel nodes?
**A:** Yes. The "Path" includes all nodes needed (travel + target). Efficiency accounts for total point cost.

### Q: Can it suggest multiple nodes at once?
**A:** Currently suggests individual nodes. For combining multiple nodes, use the top 3 summary as guidance.

## Tips & Tricks

### 1. Compare Goals
```
# What gives more damage?
suggest_optimal_nodes(build_name="MyBuild.xml", goal="damage")
suggest_optimal_nodes(build_name="MyBuild.xml", goal="resist")

# Compare top recommendations
```

### 2. Budget Planning
```
# I have 20 points total, plan in chunks
suggest_optimal_nodes(build_name="MyBuild.xml", goal="life", points_available=7)
# Allocate top 2-3
suggest_optimal_nodes(build_name="MyBuild.xml", goal="damage", points_available=7)
# Allocate top 2-3
# etc.
```

### 3. Early Versus Late Levels
```
# Early levels: focus survivability
suggest_optimal_nodes(build_name="MyBuild.xml", goal="life")

# Later levels: focus damage
suggest_optimal_nodes(build_name="MyBuild.xml", goal="damage")
```

## Troubleshooting

### "Lua bridge required"
**Solution:** Enable `POB_LUA_ENABLED=true` in your config. This tool requires the Lua bridge for accurate stat calculations.

### "No unallocated nodes found matching"
**Solutions:**
- Try a different goal: damage, defense, life, es, resist, speed
- Check if build has room to expand (not fully optimized)

### Recommendations seem wrong
**Check:**
- Is the goal one of the supported goals above?
- Is the build loaded correctly? (verify with `lua_get_stats`)
- Are you comparing efficiency or absolute gain? (efficiency is key)

## Performance Notes

- **Fast:** 20-30 seconds for typical search
- **Memory:** Uses PoB Lua bridge (requires ~100MB RAM)
- **Default:** `points_available` is 10

## Related Tools

**Discovery Workflow:**
1. `suggest_optimal_nodes` ← **AI recommendations (start here!)**
2. `get_nearby_nodes` ← Manual discovery
3. `find_path_to_node` ← Manual pathfinding
4. `lua_simulate` ← Testing stat impact

**Analysis Workflow:**
1. `analyze_defenses` ← Identify weaknesses
2. `suggest_optimal_nodes(goal="life")` ← Fix low life
3. `suggest_optimal_nodes(goal="resist")` ← Fix resists
4. `analyze_defenses` ← Verify improvements

---

**Ready to optimize your build?**

Start with: `suggest_optimal_nodes(build_name="YourBuild.xml", goal="damage")`
