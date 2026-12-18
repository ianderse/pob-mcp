import fs from "fs/promises";
import path from "path";
import { resolveBuildFile } from "./pathSanitizer.js";
import { noteIgnoredError } from "./errorHandling.js";

const MAX_LISTED_BUILDS = 20;

export async function listBuildNames(buildsDir: string): Promise<string[]> {
  const builds: string[] = [];

  const findXmlFiles = async (dir: string, relativePath: string = "") => {
    const entries = await fs.readdir(dir, { withFileTypes: true });

    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name.startsWith('~~temp~~')) {
        continue;
      }

      const fullPath = path.join(dir, entry.name);
      const relPath = relativePath ? path.join(relativePath, entry.name) : entry.name;

      if (entry.isDirectory()) {
        await findXmlFiles(fullPath, relPath);
      } else if (entry.isFile() && entry.name.endsWith('.xml')) {
        builds.push(relPath);
      }
    }
  };

  await findXmlFiles(buildsDir);
  return builds;
}

export async function missingBuildError(buildName: string, buildsDir: string): Promise<Error> {
  const builds = (await listBuildNames(buildsDir).catch(() => [])).sort();
  const shown = builds.slice(0, MAX_LISTED_BUILDS);
  const left = builds.length - shown.length;
  const available = shown.length > 0
    ? `Available builds: ${shown.join(", ")}${left > 0 ? ` (+${left} more)` : ""}.`
    : "No builds found in the Path of Building directory.";
  return new Error(`Build "${buildName}" not found. ${available} Use list_builds for the full list.`);
}

export async function readBuildFile(buildName: string, buildsDir: string): Promise<string> {
  const buildPath = resolveBuildFile(buildName, buildsDir);
  try {
    return await fs.readFile(buildPath, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw await missingBuildError(buildName, buildsDir);
    }
    throw error;
  }
}

/**
 * Read a named build, failing loudly when it does not exist.
 *
 * Swallowing the miss and continuing with whatever the Lua bridge holds reports
 * another build's numbers under the requested name, with no error.
 */
export async function readNamedBuild(buildName: string, buildsDir?: string): Promise<string> {
  if (!buildsDir) {
    throw new Error(`Cannot resolve build "${buildName}": no builds directory configured.`);
  }

  return readBuildFile(buildName, buildsDir);
}

/**
 * Load `buildName` into the Lua bridge unless that same build is already
 * loaded — reloading an identical build would reset the live spec/item-set
 * selection. Matches on name or basename (path prefixes differ by caller).
 */
export async function loadBuildIfDifferent(
  luaClient: { getBuildInfo(): Promise<{ name?: string } | undefined>; loadBuildXml(xml: string, name: string, path: string): Promise<unknown> },
  buildName: string,
  buildsDir: string
): Promise<void> {
  const strip = (n: string) => n.replace(/\.xml$/i, '');
  const basename = (n: string) => n.split(/[/\\]/).pop() ?? n;
  let needsLoad = true;
  try {
    const info = await luaClient.getBuildInfo();
    const loaded = strip(info?.name ?? '');
    const requested = strip(buildName);
    if (loaded && (loaded === requested || basename(loaded) === basename(requested))) {
      needsLoad = false; // same build — keep current Lua state
    }
  } catch (e) { noteIgnoredError("no build loaded yet", e); }

  if (needsLoad) {
    const buildXml = await readNamedBuild(buildName, buildsDir);
    await luaClient.loadBuildXml(buildXml, buildName, resolveBuildFile(buildName, buildsDir));
  }
}
