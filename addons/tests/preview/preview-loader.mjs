// Node loader for the preview harness: redirects the two Minecraft modules to
// the browser-driven preview mocks.
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "@minecraft/server") {
    return { url: new URL("./preview-server.mjs", import.meta.url).href, shortCircuit: true };
  }
  if (specifier === "@minecraft/server-ui") {
    return { url: new URL("./preview-ui.mjs", import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
