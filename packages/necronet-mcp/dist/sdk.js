// Loads the Necronet SDK. Prefers the built package (`necronet` via the file: dependency);
// falls back to the SDK's TypeScript source in the monorepo, which needs a Node that can
// strip types (22.6+ with --experimental-strip-types, 23.6+ by default).
// The types below mirror packages/necronet/src so this package compiles on its own.
var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
let cached;
export function loadSdk() {
    cached ??= (async () => {
        const pkg = "necronet"; // a variable, so tsc doesn't look for the package's types
        try {
            return (await import(__rewriteRelativeImportExtension(pkg)));
        }
        catch (first) {
            const source = new URL("../../necronet/src/index.ts", import.meta.url).href;
            try {
                return (await import(__rewriteRelativeImportExtension(source)));
            }
            catch (second) {
                throw new Error(`Could not load the Necronet SDK. Build packages/necronet (npm run build), or run this server with ` +
                    `node --experimental-strip-types. (${first.message}; ${second.message})`);
            }
        }
    })();
    return cached;
}
